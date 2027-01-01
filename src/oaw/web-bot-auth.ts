import {
  createHash,
  createPublicKey,
  timingSafeEqual,
  verify as cryptoVerify,
  type JsonWebKey as CryptoJsonWebKey,
} from 'node:crypto';
import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { getDefaultReplayStore, type ReplayStore } from './replay-store';

export type BotAuthMode = 'off' | 'optional' | 'required';

export type DnsLookupEntry = {
  address: string;
  family: number;
};

export type DnsLookupFn = (hostname: string) => Promise<readonly DnsLookupEntry[]>;

export type SignatureAgentJwk = {
  kty: string;
  crv?: string;
  x?: string;
  y?: string;
  kid?: string;
  alg?: string;
  use?: string;
  key_ops?: string[];
  [key: string]: unknown;
};

export type WebBotAuthOptions = {
  rawBody: Uint8Array;
  publicPath: string;
  publicAuthority: string;
  mode?: BotAuthMode;
  replayStore?: ReplayStore;
  lookupDns?: DnsLookupFn;
  fetchImpl?: typeof fetch;
  nowSeconds?: number;
  localDirectoryJwks?: readonly SignatureAgentJwk[];
  directoryTimeoutMs?: number;
  directoryMaxBytes?: number;
};

export type WebBotAuthResult =
  | {
      ok: true;
      authenticated: boolean;
      mode: BotAuthMode;
      keyId?: string;
      agentUrl?: string;
      algorithm?: string;
      nonce?: string;
    }
  | {
      ok: false;
      status: 401;
      error: string;
      detail: string;
      wwwAuthenticate: string;
    };

const MAX_DIRECTORY_BYTES = 64 * 1024;
const DIRECTORY_TIMEOUT_MS = 2000;
const MAX_CLOCK_SKEW_SECONDS = 30;
const MAX_SIGNATURE_WINDOW_SECONDS = 300;
const SUPPORTED_ALGS = new Set(['ed25519', 'ecdsa-p256-sha256']);

export function getBotAuthMode(env: Record<string, string | undefined> = process.env): BotAuthMode {
  const raw = env.OAW_BOT_AUTH_MODE?.trim().toLowerCase();
  if (raw === 'off' || raw === 'optional' || raw === 'required') return raw;
  return 'optional';
}

export function buildPublicRequestContext(
  request: Request,
  canonicalPath?: string,
): { publicAuthority: string; publicPath: string; publicUrl: string } {
  const url = new URL(request.url);
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : url.protocol.replace(/:$/, '') || 'https';
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const hostHeader = request.headers.get('host')?.trim();
  const publicAuthority = forwardedHost || hostHeader || url.host;
  const publicPath = canonicalPath ?? url.pathname;
  const normalizedPath = publicPath.startsWith('/') ? publicPath : `/${publicPath}`;
  return {
    publicAuthority,
    publicPath: normalizedPath,
    publicUrl: `${proto}://${publicAuthority}${normalizedPath}`,
  };
}

function unauthorized(error: string, detail: string): WebBotAuthResult {
  return {
    ok: false,
    status: 401,
    error,
    detail,
    wwwAuthenticate: `Signature realm="oaw", error="${error}"`,
  };
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const val = Number(part);
    if (!Number.isInteger(val) || val < 0 || val > 255) return null;
    nums.push(val);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isRestrictedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function expandIpv6Groups(rawIp: string): number[] | null {
  const zoneIndex = rawIp.indexOf('%');
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segmentStr: string): number[] | null => {
    if (!segmentStr) return [];
    const tokens = segmentStr.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]!;
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIpv4Octets(token);
        if (!ipv4) return null;
        out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
        out.push(Number.parseInt(token, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const head = parseSegmentList(doubleColonParts[0]!);
  const tail = parseSegmentList(doubleColonParts[1]!);
  if (!head || !tail) return null;
  const missing = 8 - (head.length + tail.length);
  if (missing < 1) return null;
  return [...head, ...Array<number>(missing).fill(0), ...tail];
}

export function isRestrictedIp(rawIp: string): boolean {
  const trimmed = rawIp.trim().replace(/^\[|\]$/g, '');
  const version = isIP(trimmed);
  if (version === 4) {
    const octets = parseIpv4Octets(trimmed);
    return octets ? isRestrictedIpv4Octets(octets) : true;
  }
  if (version === 6) {
    const groups = expandIpv6Groups(trimmed);
    if (!groups) return true;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];

    const allZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
    // :: unspecified & ::1 loopback
    if (allZeroPrefix && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
      return true;
    }
    // IPv4-mapped IPv6 ::ffff:0:0/96 or IPv4-compatible ::/96
    if (allZeroPrefix && (g5 === 0xffff || g5 === 0)) {
      const octets: [number, number, number, number] = [
        (g6 >> 8) & 0xff,
        g6 & 0xff,
        (g7 >> 8) & 0xff,
        g7 & 0xff,
      ];
      return isRestrictedIpv4Octets(octets);
    }
    // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const octets: [number, number, number, number] = [
        (g6 >> 8) & 0xff,
        g6 & 0xff,
        (g7 >> 8) & 0xff,
        g7 & 0xff,
      ];
      return isRestrictedIpv4Octets(octets);
    }
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
      return true;
    }
    // Unique local fc00::/7
    if ((g0 & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10
    if ((g0 & 0xffc0) === 0xfe80) return true;
    // Multicast ff00::/8
    if ((g0 & 0xff00) === 0xff00) return true;
    return false;
  }

  // Fallback: check if stripped host looks like IPv4/IPv6 literal we failed to classify
  const maybeIpv4 = parseIpv4Octets(trimmed);
  if (maybeIpv4) return isRestrictedIpv4Octets(maybeIpv4);
  return true;
}

function parseContentDigestSha256(headerValue: string): string | null {
  const parts = headerValue.split(',');
  for (const rawPart of parts) {
    const part = rawPart.trim();
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const alg = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    if (alg === 'sha-256' && val.startsWith(':') && val.endsWith(':') && val.length > 2) {
      return val.slice(1, -1);
    }
  }
  return null;
}

export function verifyContentDigestHeader(
  rawBody: Uint8Array,
  headerValue: string | null,
): boolean {
  if (!headerValue) return false;
  const providedBase64 = parseContentDigestSha256(headerValue);
  if (!providedBase64) return false;

  const expectedDigest = createHash('sha256').update(rawBody).digest();
  let providedDigest: Buffer;
  try {
    providedDigest = Buffer.from(providedBase64, 'base64');
  } catch {
    return false;
  }
  if (providedDigest.length !== expectedDigest.length) return false;
  // Also ensure canonical base64 encoding matches (prevents non-canonical padding ambiguity)
  if (providedDigest.toString('base64') !== providedBase64) return false;
  return timingSafeEqual(providedDigest, expectedDigest);
}

type ParsedSignatureInput = {
  label: string;
  rawMemberValue: string;
  components: string[];
  params: Record<string, string | number>;
};

function splitTopLevelCommas(header: string): string[] {
  const members: string[] = [];
  let current = '';
  let inQuotes = false;
  let inParens = false;
  let escaped = false;

  for (let i = 0; i < header.length; i += 1) {
    const ch = header[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inQuotes) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (!inQuotes) {
      if (ch === '(') inParens = true;
      else if (ch === ')') inParens = false;
      else if (ch === ',' && !inParens) {
        if (current.trim()) members.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) members.push(current.trim());
  return members;
}

function parseSignatureInputHeader(header: string): ParsedSignatureInput[] {
  const results: ParsedSignatureInput[] = [];
  for (const member of splitTopLevelCommas(header)) {
    const eqIdx = member.indexOf('=');
    if (eqIdx <= 0) continue;
    const label = member.slice(0, eqIdx).trim();
    const rawMemberValue = member.slice(eqIdx + 1).trim();
    if (!rawMemberValue.startsWith('(')) continue;

    // Find matching closing paren outside quotes
    let closeParen = -1;
    let inQuotes = false;
    let escaped = false;
    for (let i = 1; i < rawMemberValue.length; i += 1) {
      const ch = rawMemberValue[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inQuotes) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === ')' && !inQuotes) {
        closeParen = i;
        break;
      }
    }
    if (closeParen < 0) continue;

    const innerListStr = rawMemberValue.slice(1, closeParen).trim();
    const components: string[] = [];
    const compRegex = /"([^"\\]*(?:\\.[^"\\]*)*)"/g;
    let match: RegExpExecArray | null;
    let consumed = '';
    while ((match = compRegex.exec(innerListStr)) !== null) {
      components.push(match[1]!.replace(/\\(["\\])/g, '$1'));
      consumed += `${match[0]} `;
    }
    if (components.length === 0 && innerListStr.length > 0) continue;
    // Reject trailing unquoted junk inside (...)
    const leftover = innerListStr.replace(compRegex, '').trim();
    if (leftover.length > 0 || consumed.length === 0) continue;

    const paramsStr = rawMemberValue.slice(closeParen + 1);
    const params: Record<string, string | number> = {};
    for (const rawParam of paramsStr.split(';')) {
      const p = rawParam.trim();
      if (!p) continue;
      const pEq = p.indexOf('=');
      if (pEq <= 0) continue;
      const key = p.slice(0, pEq).trim();
      const val = p.slice(pEq + 1).trim();
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
        params[key] = val.slice(1, -1).replace(/\\(["\\])/g, '$1');
      } else if (/^-?\d+$/.test(val)) {
        params[key] = Number.parseInt(val, 10);
      } else {
        params[key] = val;
      }
    }

    results.push({ label, rawMemberValue, components, params });
  }
  return results;
}

function parseSignatureHeader(header: string): Map<string, Buffer> {
  const map = new Map<string, Buffer>();
  for (const member of splitTopLevelCommas(header)) {
    const eqIdx = member.indexOf('=');
    if (eqIdx <= 0) continue;
    const label = member.slice(0, eqIdx).trim();
    const val = member.slice(eqIdx + 1).trim();
    if (val.startsWith(':') && val.endsWith(':') && val.length > 2) {
      const b64 = val.slice(1, -1);
      map.set(label, Buffer.from(b64, 'base64'));
    }
  }
  return map;
}

function resolveComponentValue(
  component: string,
  request: Request,
  publicAuthority: string,
  publicPath: string,
): string | null {
  switch (component) {
    case '@method':
      return request.method.toUpperCase();
    case '@authority':
      return publicAuthority;
    case '@path':
      return publicPath;
    case '@scheme':
      return new URL(request.url).protocol.replace(/:$/, '');
    default: {
      if (component.startsWith('@')) return null;
      const val = request.headers.get(component);
      if (val === null) return null;
      return val.trim().replace(/\s+/g, ' ');
    }
  }
}

function buildSignatureBase(
  parsed: ParsedSignatureInput,
  request: Request,
  publicAuthority: string,
  publicPath: string,
): string | null {
  const lines: string[] = [];
  for (const component of parsed.components) {
    const value = resolveComponentValue(component, request, publicAuthority, publicPath);
    if (value === null) return null;
    lines.push(`"${component}": ${value}`);
  }
  lines.push(`"@signature-params": ${parsed.rawMemberValue}`);
  return lines.join('\n');
}

function parseSignatureAgentHeader(raw: string): URL | null {
  let trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > maxBytes) {
      throw new Error('directory_too_large');
    }
  }

  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error('directory_too_large');
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('directory_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function jwkMatchesAlg(jwk: SignatureAgentJwk, alg: string | undefined): boolean {
  if (!alg) {
    return (
      (jwk.kty === 'OKP' && jwk.crv === 'Ed25519') || (jwk.kty === 'EC' && jwk.crv === 'P-256')
    );
  }
  if (alg === 'ed25519') {
    return (
      jwk.kty === 'OKP' && jwk.crv === 'Ed25519' && (!jwk.alg || jwk.alg.toLowerCase() === 'eddsa')
    );
  }
  if (alg === 'ecdsa-p256-sha256') {
    return (
      jwk.kty === 'EC' && jwk.crv === 'P-256' && (!jwk.alg || jwk.alg.toLowerCase() === 'es256')
    );
  }
  return false;
}

function selectDirectoryJwk(
  keys: readonly SignatureAgentJwk[],
  keyId: string | undefined,
  alg: string | undefined,
): SignatureAgentJwk | null {
  for (const jwk of keys) {
    if (!jwk || typeof jwk !== 'object') continue;
    if (keyId && jwk.kid !== keyId) continue;
    if (jwkMatchesAlg(jwk, alg)) return jwk;
  }
  return null;
}

function parseLocalDirectoryJwks(
  override?: readonly SignatureAgentJwk[],
  env: Record<string, string | undefined> = process.env,
): SignatureAgentJwk[] {
  if (override) return [...override];
  const raw = env.OAW_SIGNATURE_DIRECTORY_PUBLIC_JWK?.trim();
  if (!raw) return [];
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

async function resolveSignatureAgentKeys(
  agentUrl: URL,
  opts: {
    lookupDns: DnsLookupFn;
    fetchImpl: typeof fetch;
    timeoutMs: number;
    maxBytes: number;
  },
): Promise<{ keys: SignatureAgentJwk[] } | { error: string; detail: string }> {
  const rawHostname = agentUrl.hostname.replace(/^\[|\]$/g, '');
  if (isIP(rawHostname) !== 0) {
    if (isRestrictedIp(rawHostname)) {
      return { error: 'ssrf_blocked', detail: 'Signature-Agent IP literal is restricted.' };
    }
  } else {
    let records: readonly DnsLookupEntry[];
    try {
      records = await opts.lookupDns(rawHostname);
    } catch {
      return { error: 'agent_dns_failed', detail: 'Failed to resolve Signature-Agent host.' };
    }
    if (records.length === 0) {
      return { error: 'agent_dns_failed', detail: 'Signature-Agent host resolved to no IPs.' };
    }
    for (const record of records) {
      if (isRestrictedIp(record.address)) {
        return {
          error: 'ssrf_blocked',
          detail: 'Signature-Agent host resolved to a restricted IP address.',
        };
      }
    }
  }

  let response: Response;
  try {
    response = await opts.fetchImpl(agentUrl.toString(), {
      method: 'GET',
      headers: { Accept: 'application/http-message-signatures-directory+json, application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch {
    return { error: 'agent_fetch_failed', detail: 'Failed to fetch Signature-Agent directory.' };
  }

  if (response.status >= 300 && response.status < 400) {
    return { error: 'ssrf_redirect_blocked', detail: 'Signature-Agent redirects are forbidden.' };
  }
  if (!response.ok) {
    return {
      error: 'agent_fetch_failed',
      detail: `Signature-Agent directory returned HTTP ${response.status}.`,
    };
  }

  let rawBytes: Uint8Array;
  try {
    rawBytes = await readResponseWithLimit(response, opts.maxBytes);
  } catch {
    return {
      error: 'agent_directory_too_large',
      detail: 'Signature-Agent directory exceeded 64 KB size limit.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    return { error: 'invalid_agent_directory', detail: 'Signature-Agent JSON is malformed.' };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !Array.isArray((parsed as { keys?: unknown }).keys)
  ) {
    return {
      error: 'invalid_agent_directory',
      detail: 'Signature-Agent directory must contain a keys array.',
    };
  }

  return { keys: (parsed as { keys: SignatureAgentJwk[] }).keys };
}

function verifySignatureBytes(
  jwk: SignatureAgentJwk,
  alg: string | undefined,
  signatureBase: string,
  signatureBytes: Buffer,
): boolean {
  try {
    const publicKey = createPublicKey({
      key: jwk as unknown as CryptoJsonWebKey,
      format: 'jwk',
    });
    const effectiveAlg = alg ?? (jwk.kty === 'OKP' ? 'ed25519' : 'ecdsa-p256-sha256');
    const data = Buffer.from(signatureBase, 'utf8');

    if (effectiveAlg === 'ed25519') {
      return cryptoVerify(null, data, publicKey, signatureBytes);
    }
    if (effectiveAlg === 'ecdsa-p256-sha256') {
      if (signatureBytes.length !== 64) return false;
      return cryptoVerify(
        'sha256',
        data,
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        signatureBytes,
      );
    }
    return false;
  } catch {
    return false;
  }
}

export async function verifyWebBotAuth(
  request: Request,
  opts: WebBotAuthOptions,
): Promise<WebBotAuthResult> {
  const mode = opts.mode ?? getBotAuthMode();
  if (mode === 'off') {
    return { ok: true, authenticated: false, mode };
  }

  const sigHeader = request.headers.get('signature');
  const sigInputHeader = request.headers.get('signature-input');
  const sigAgentHeader = request.headers.get('signature-agent');
  const hasAnyAuthHeader = Boolean(sigHeader || sigInputHeader || sigAgentHeader);

  if (!hasAnyAuthHeader) {
    if (mode === 'optional') {
      return { ok: true, authenticated: false, mode };
    }
    return unauthorized('missing_signature', 'HTTP Message Signature headers are required.');
  }

  if (!sigHeader || !sigInputHeader) {
    return unauthorized(
      'invalid_signature',
      'Both Signature and Signature-Input headers are required.',
    );
  }

  const method = request.method.toUpperCase();
  const hasBody = opts.rawBody.byteLength > 0 || method === 'POST';

  if (hasBody) {
    const contentDigestHeader = request.headers.get('content-digest');
    if (!verifyContentDigestHeader(opts.rawBody, contentDigestHeader)) {
      return unauthorized('invalid_content_digest', 'Content-Digest sha-256 verification failed.');
    }
  } else if (request.headers.has('content-digest')) {
    if (!verifyContentDigestHeader(opts.rawBody, request.headers.get('content-digest'))) {
      return unauthorized('invalid_content_digest', 'Content-Digest sha-256 verification failed.');
    }
  }

  const parsedInputs = parseSignatureInputHeader(sigInputHeader);
  const parsedSigs = parseSignatureHeader(sigHeader);
  const candidate = parsedInputs.find((entry) => parsedSigs.has(entry.label));

  if (!candidate) {
    return unauthorized(
      'invalid_signature_input',
      'No matching label found between Signature and Signature-Input.',
    );
  }

  const signatureBytes = parsedSigs.get(candidate.label)!;
  const coveredSet = new Set(candidate.components);
  if (!coveredSet.has('@method') || !coveredSet.has('@authority') || !coveredSet.has('@path')) {
    return unauthorized(
      'missing_covered_components',
      'Signature must cover @method, @authority, and @path.',
    );
  }
  if (hasBody && !coveredSet.has('content-digest')) {
    return unauthorized(
      'missing_covered_components',
      'Signature must cover content-digest on requests with a body.',
    );
  }

  const rawAlg =
    typeof candidate.params.alg === 'string' ? candidate.params.alg.toLowerCase() : undefined;
  if (rawAlg && !SUPPORTED_ALGS.has(rawAlg)) {
    return unauthorized('unsupported_algorithm', `Unsupported signature algorithm: ${rawAlg}`);
  }

  const nonce = typeof candidate.params.nonce === 'string' ? candidate.params.nonce.trim() : '';
  if (!nonce) {
    return unauthorized('missing_nonce', 'Signature-Input must include a non-empty nonce.');
  }

  const created = candidate.params.created;
  const expires = candidate.params.expires;
  if (
    typeof created !== 'number' ||
    typeof expires !== 'number' ||
    !Number.isFinite(created) ||
    !Number.isFinite(expires)
  ) {
    return unauthorized(
      'invalid_signature_timestamps',
      'Signature-Input must include numeric created and expires timestamps.',
    );
  }

  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (created > now + MAX_CLOCK_SKEW_SECONDS) {
    return unauthorized(
      'signature_not_yet_valid',
      'Signature created timestamp is too far in the future.',
    );
  }
  if (expires <= now) {
    return unauthorized('signature_expired', 'Signature has expired.');
  }
  if (expires < created || expires - created > MAX_SIGNATURE_WINDOW_SECONDS) {
    return unauthorized(
      'invalid_signature_window',
      'Signature validity window must be between 0 and 300 seconds.',
    );
  }

  const keyId = typeof candidate.params.keyid === 'string' ? candidate.params.keyid : undefined;

  let directoryKeys: SignatureAgentJwk[];
  let agentUrlString: string | undefined;

  if (sigAgentHeader) {
    const parsedAgentUrl = parseSignatureAgentHeader(sigAgentHeader);
    if (!parsedAgentUrl) {
      return unauthorized(
        'invalid_signature_agent',
        'Signature-Agent must be a valid https:// URL.',
      );
    }
    agentUrlString = parsedAgentUrl.toString();

    const lookupDns: DnsLookupFn =
      opts.lookupDns ?? ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
    const fetchImpl = opts.fetchImpl ?? fetch;

    const resolved = await resolveSignatureAgentKeys(parsedAgentUrl, {
      lookupDns,
      fetchImpl,
      timeoutMs: opts.directoryTimeoutMs ?? DIRECTORY_TIMEOUT_MS,
      maxBytes: opts.directoryMaxBytes ?? MAX_DIRECTORY_BYTES,
    });
    if ('error' in resolved) {
      return unauthorized(resolved.error, resolved.detail);
    }
    directoryKeys = resolved.keys;
  } else {
    directoryKeys = parseLocalDirectoryJwks(opts.localDirectoryJwks);
    if (directoryKeys.length === 0) {
      return unauthorized(
        'missing_signature_agent',
        'Signature-Agent header is required when no local directory JWK is configured.',
      );
    }
  }

  const jwk = selectDirectoryJwk(directoryKeys, keyId, rawAlg);
  if (!jwk) {
    return unauthorized('unknown_key', 'No matching public key found in key directory.');
  }

  const signatureBase = buildSignatureBase(
    candidate,
    request,
    opts.publicAuthority,
    opts.publicPath,
  );
  if (!signatureBase) {
    return unauthorized(
      'invalid_signature_base',
      'Failed to reconstruct RFC 9421 signature base from covered components.',
    );
  }

  if (!verifySignatureBytes(jwk, rawAlg, signatureBase, signatureBytes)) {
    return unauthorized(
      'invalid_signature',
      'HTTP Message Signature cryptographic verification failed.',
    );
  }

  const replayStore = opts.replayStore ?? getDefaultReplayStore();
  const ttlSeconds = Math.max(1, Math.min(MAX_SIGNATURE_WINDOW_SECONDS, Math.ceil(expires - now)));
  const claimed = await replayStore.claimOnce(`wba:${nonce}`, ttlSeconds);
  if (!claimed) {
    return unauthorized('replayed_nonce', 'Signature nonce has already been used.');
  }

  return {
    ok: true,
    authenticated: true,
    mode,
    keyId: jwk.kid ?? keyId,
    agentUrl: agentUrlString,
    algorithm: rawAlg ?? (jwk.kty === 'OKP' ? 'ed25519' : 'ecdsa-p256-sha256'),
    nonce,
  };
}
