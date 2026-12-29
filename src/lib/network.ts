/**
 * Sanctioned network helper for tools with `flags.network` (such as
 * `code/http-client`). Kept in `src/lib/` so `src/tools/**` and `src/engines/**`
 * remain locked down against direct `fetch` / `XMLHttpRequest` / WebSocket calls.
 *
 * Never sends any request on import or mount: `sendUserRequest` only runs when
 * called by an explicit user action.
 */
import type { Method } from '@/engines/http-request';
import { withTimeoutSignal } from './abort';
import { abortError, isAbortError, ToolError } from './errors';
import { s } from '@/strings/lib/network';

export const DEFAULT_TIMEOUT_MS = 30_000;
export const MAX_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

export type UserRequestOptions = {
  method: Method;
  url: string;
  headers: readonly { name: string; value: string }[];
  body?: string | FormData | URLSearchParams | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResponseBytes?: number;
};

export type UserResponse = {
  status: number;
  statusText: string;
  ok: boolean;
  redirected: boolean;
  finalUrl: string;
  durationMs: number;
  sizeBytes: number;
  truncated: boolean;
  headers: { name: string; value: string }[];
  bodyText: string | null;
  bodyBase64: string | null;
  contentType: string;
};

function validateRequestUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new ToolError(s.noUrl);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch (cause) {
    throw new ToolError(s.badUrl, { detail: s.badUrlDetail, cause });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ToolError(s.badScheme(parsed.protocol.slice(0, -1)), { detail: s.badUrlDetail });
  }
  return parsed.href;
}

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(100, Math.round(timeoutMs)));
}

function clampMaxResponseBytes(maxBytes: number | undefined): number {
  if (maxBytes === undefined || !Number.isFinite(maxBytes)) return DEFAULT_MAX_RESPONSE_BYTES;
  return Math.max(1, Math.floor(maxBytes));
}

function buildHeaders(entries: readonly { name: string; value: string }[]): Headers {
  const headers = new Headers();
  for (const entry of entries) {
    const name = entry.name.trim();
    if (!name) continue;
    try {
      headers.append(name, entry.value);
    } catch (cause) {
      throw new ToolError(s.invalidHeader(name), { cause });
    }
  }
  return headers;
}

function isTextualContentType(contentType: string, bytes: Uint8Array): boolean {
  const mime = (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
  if (mime) {
    if (mime.startsWith('text/')) return true;
    if (
      mime === 'application/json' ||
      mime === 'application/xml' ||
      mime === 'application/javascript' ||
      mime === 'application/ecmascript' ||
      mime === 'application/x-www-form-urlencoded' ||
      mime === 'application/graphql' ||
      mime === 'application/yaml' ||
      mime === 'application/x-yaml' ||
      mime === 'application/sql' ||
      mime === 'image/svg+xml'
    ) {
      return true;
    }
    if (mime.endsWith('+json') || mime.endsWith('+xml')) return true;
    return false;
  }
  // Empty content-type: treat as text if it contains no NUL bytes.
  for (let i = 0; i < Math.min(bytes.length, 4096); i += 1) {
    if (bytes[i] === 0) return false;
  }
  return true;
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + CHUNK)));
  }
  return btoa(parts.join(''));
}

async function readBoundedBody(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      return { bytes: buffer.subarray(0, maxBytes), truncated: true };
    }
    return { bytes: buffer, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    for (;;) {
      if (signal.aborted) {
        throw signal.reason instanceof Error ? signal.reason : abortError();
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.length === 0) continue;

      if (total + value.length > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        total = maxBytes;
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      total += value.length;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return { bytes: out, truncated };
}

/**
 * Executes a single user-initiated HTTP/HTTPS request using `fetch` with
 * `credentials: 'omit'`, timeout protection, bounded body streaming, and
 * structured `ToolError` reporting for CORS/CSP/timeout/validation issues.
 */
export async function sendUserRequest(options: UserRequestOptions): Promise<UserResponse> {
  if (options.signal?.aborted) throw abortError();

  const url = validateRequestUrl(options.url);
  const method = options.method;
  const hasBody = options.body !== undefined && options.body !== null;
  if (hasBody && (method === 'GET' || method === 'HEAD')) {
    throw new ToolError(s.bodyNotAllowed(method));
  }

  const headers = buildHeaders(options.headers);
  const timeoutMs = clampTimeoutMs(options.timeoutMs);
  const maxResponseBytes = clampMaxResponseBytes(options.maxResponseBytes);
  const timeout = withTimeoutSignal(options.signal, timeoutMs);

  let cspViolated = false;
  const onCspViolation = (event: Event) => {
    const directive = (event as SecurityPolicyViolationEvent).violatedDirective ?? '';
    if (directive.startsWith('connect-src')) cspViolated = true;
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('securitypolicyviolation', onCspViolation);
  }

  const startedAt = performance.now();
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: hasBody ? options.body : undefined,
      credentials: 'omit',
      signal: timeout.signal,
    });

    const { bytes, truncated } = await readBoundedBody(response, maxResponseBytes, timeout.signal);
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const contentType = response.headers.get('content-type') ?? '';
    const responseHeaders: { name: string; value: string }[] = [];
    response.headers.forEach((value, name) => {
      responseHeaders.push({ name, value });
    });

    let bodyText: string | null = null;
    let bodyBase64: string | null = null;
    if (bytes.length === 0) {
      bodyText = '';
    } else if (isTextualContentType(contentType, bytes)) {
      bodyText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } else {
      bodyBase64 = bytesToBase64(bytes);
    }

    return {
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      redirected: response.redirected,
      finalUrl: response.url || url,
      durationMs,
      sizeBytes: bytes.length,
      truncated,
      headers: responseHeaders,
      bodyText,
      bodyBase64,
      contentType,
    };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    if (options.signal?.aborted) throw abortError();
    if (
      timeout.signal.aborted &&
      timeout.signal.reason instanceof Error &&
      timeout.signal.reason.name === 'TimeoutError'
    ) {
      throw new ToolError(s.timedOut(Math.max(1, Math.round(timeoutMs / 1000))), { cause: error });
    }
    if (isAbortError(error)) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ToolError(s.timedOut(Math.max(1, Math.round(timeoutMs / 1000))), {
          cause: error,
        });
      }
      throw abortError();
    }
    if (cspViolated) {
      throw new ToolError(s.cspBlocked, { detail: s.cspBlockedDetail, cause: error });
    }
    throw new ToolError(s.corsOrNetwork, { detail: s.corsOrNetworkDetail, cause: error });
  } finally {
    timeout.dispose();
    if (typeof document !== 'undefined') {
      document.removeEventListener('securitypolicyviolation', onCspViolation);
    }
  }
}
