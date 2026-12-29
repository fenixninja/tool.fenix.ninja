// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolError } from './errors';
import { sendUserRequest } from './network';

describe('sendUserRequest', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects empty, malformed, and non-HTTP(S) URLs before calling fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    for (const url of ['', '   ', 'not a url', 'ftp://example.com/a', 'file:///etc/passwd']) {
      await expect(sendUserRequest({ method: 'GET', url, headers: [] })).rejects.toBeInstanceOf(
        ToolError,
      );
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects GET/HEAD requests that carry a body', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(
      sendUserRequest({
        method: 'GET',
        url: 'https://example.com/api',
        headers: [],
        body: '{"a":1}',
      }),
    ).rejects.toBeInstanceOf(ToolError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends requests with credentials omit and decodes text/JSON responses', async () => {
    const fetchSpy = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      expect(init?.method).toBe('POST');
      return new Response(JSON.stringify({ ok: true }), {
        status: 201,
        statusText: 'Created',
        headers: { 'content-type': 'application/json; charset=utf-8', 'x-req': 'abc' },
      });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await sendUserRequest({
      method: 'POST',
      url: 'https://api.example.com/items',
      headers: [{ name: 'Accept', value: 'application/json' }],
      body: '{"name":"test"}',
    });

    expect(result.status).toBe(201);
    expect(result.statusText).toBe('Created');
    expect(result.ok).toBe(true);
    expect(result.contentType).toContain('application/json');
    expect(result.bodyText).toBe('{"ok":true}');
    expect(result.bodyBase64).toBeNull();
    expect(result.truncated).toBe(false);
    expect(result.headers).toContainEqual({ name: 'x-req', value: 'abc' });
  });

  it('encodes binary responses as base64', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00]);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(bytes, { status: 200, headers: { 'content-type': 'image/png' } }),
      ),
    );

    const result = await sendUserRequest({
      method: 'GET',
      url: 'https://example.com/logo.png',
      headers: [],
    });

    expect(result.bodyText).toBeNull();
    expect(result.bodyBase64).toBe(btoa(String.fromCharCode(...bytes)));
    expect(result.sizeBytes).toBe(5);
  });

  it('truncates streamed responses at maxResponseBytes without OOM', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([65, 66, 67, 68])); // ABCD
        controller.enqueue(new Uint8Array([69, 70, 71, 72])); // EFGH
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(stream, { status: 200, headers: { 'content-type': 'text/plain' } }),
      ),
    );

    const result = await sendUserRequest({
      method: 'GET',
      url: 'https://example.com/large.txt',
      headers: [],
      maxResponseBytes: 6,
    });

    expect(result.truncated).toBe(true);
    expect(result.sizeBytes).toBe(6);
    expect(result.bodyText).toBe('ABCDEF');
  });

  it('maps network/CORS TypeError into a helpful ToolError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    let caught: unknown;
    try {
      await sendUserRequest({ method: 'GET', url: 'https://blocked.example/', headers: [] });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ToolError);
    expect((caught as ToolError).detail).toContain('CORS');
  });

  it('detects CSP connect-src violation and surfaces reload guidance', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const event = new Event('securitypolicyviolation') as SecurityPolicyViolationEvent;
        Object.defineProperty(event, 'violatedDirective', { value: 'connect-src' });
        document.dispatchEvent(event);
        throw new TypeError('Failed to fetch');
      }),
    );

    let caught: unknown;
    try {
      await sendUserRequest({ method: 'GET', url: 'https://api.example.com/', headers: [] });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ToolError);
    expect((caught as ToolError).message).toContain('Content Security Policy');
    expect((caught as ToolError).detail).toContain('Reload');
  });

  it('converts user abort into AbortError and timeout into timeout ToolError', async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: RequestInfo | URL, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
            });
          }),
      ),
    );

    const abortedPromise = sendUserRequest({
      method: 'GET',
      url: 'https://example.com/slow',
      headers: [],
      signal: controller.signal,
    });
    controller.abort();
    await expect(abortedPromise).rejects.toMatchObject({ name: 'AbortError' });

    const timedOutPromise = sendUserRequest({
      method: 'GET',
      url: 'https://example.com/hang',
      headers: [],
      timeoutMs: 100,
    });
    await expect(timedOutPromise).rejects.toBeInstanceOf(ToolError);
  });
});
