// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildSandboxedWorkerScript,
  buildTier1IframeHtml,
  clampSandboxTimeoutMs,
  LOCKED_GLOBAL_APIS,
  LOCKED_NAVIGATOR_APIS,
  runSandboxedJs,
  TIER1_IFRAME_CSP,
} from './sandbox';

describe('sandbox script & iframe hardening', () => {
  it('never uses eval or new Function in sandbox.ts', () => {
    const source = readFileSync(path.join(process.cwd(), 'src/lib/sandbox.ts'), 'utf8');
    expect(source).not.toMatch(/\beval\s*\(/);
    expect(source).not.toMatch(/\bnew\s+Function\b/);
  });

  it('clamps timeoutMs within safe bounds', () => {
    expect(clampSandboxTimeoutMs(undefined)).toBe(3000);
    expect(clampSandboxTimeoutMs(10)).toBe(100);
    expect(clampSandboxTimeoutMs(50_000)).toBe(10_000);
    expect(clampSandboxTimeoutMs(2500)).toBe(2500);
  });

  it('builds a Tier 1 iframe document with strict connect-src none CSP', () => {
    const html = buildTier1IframeHtml('chan-1');
    expect(html).toContain(TIER1_IFRAME_CSP);
    expect(html).toContain("connect-src 'none'");
    expect(html).toContain('worker-src blob:');
    expect(html).toContain('"chan-1"');
  });

  it('builds a Tier 2 worker script that locks down every network and storage API non-configurably', () => {
    const script = buildSandboxedWorkerScript('chan-2');
    for (const api of LOCKED_GLOBAL_APIS) {
      expect(script).toContain(api);
    }
    for (const api of LOCKED_NAVIGATOR_APIS) {
      expect(script).toContain(api);
    }
    expect(script).toContain('configurable: false');
    expect(script).toContain('writable: false');
    expect(script).toContain("'use strict';");
  });
});

describe('runSandboxedJs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('runs via Tier 1 opaque sandboxed iframe (without allow-same-origin) and verifies origin === null', async () => {
    const onConsole = vi.fn();
    const runPromise = runSandboxedJs({
      code: 'console.log("hello", 42);',
      timeoutMs: 2000,
      onConsole,
    });

    const iframe = document.body.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(iframe!.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(iframe!.srcdoc).toContain("connect-src 'none'");

    const channelMatch = /var CHANNEL = "([^"]+)"/.exec(iframe!.srcdoc);
    expect(channelMatch).not.toBeNull();
    const channelId = channelMatch![1]!;

    // Messages from wrong origin or wrong source must be ignored.
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'https://evil.example',
        source: iframe!.contentWindow,
        data: { channelId, kind: 'console', level: 'log', args: ['spoofed'] },
      }),
    );

    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'null',
        source: iframe!.contentWindow,
        data: { channelId, kind: 'console', level: 'log', args: ['hello', '42'], timestampMs: 3 },
      }),
    );
    window.dispatchEvent(
      new MessageEvent('message', {
        origin: 'null',
        source: iframe!.contentWindow,
        data: { channelId, kind: 'done' },
      }),
    );

    const result = await runPromise;
    expect(result.tier).toBe('iframe-worker');
    expect(result.timedOut).toBe(false);
    expect(result.logs).toEqual([{ level: 'log', args: ['hello', '42'], timestampMs: 3 }]);
    expect(onConsole).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('iframe')).toBeNull();
  });

  it('falls back to Tier 2 hardened Worker when Tier 1 reports SecurityError (WebKit)', async () => {
    const terminated = vi.fn();
    const posted: unknown[] = [];

    class FakeWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      constructor(public url: string) {
        queueMicrotask(() => {
          // Extract channelId from blob stored on fake URL or trigger ready using intercepted Blob
          const channelId = lastWorkerChannel;
          this.onmessage?.({ data: { channelId, kind: 'ready' } } as MessageEvent);
        });
      }
      postMessage(data: unknown) {
        posted.push(data);
        const msg = data as { channelId: string; type: string };
        if (msg.type === 'run') {
          this.onmessage?.({
            data: { channelId: msg.channelId, kind: 'console', level: 'info', args: ['tier2-ok'] },
          } as MessageEvent);
          this.onmessage?.({
            data: { channelId: msg.channelId, kind: 'done' },
          } as MessageEvent);
        }
      }
      terminate = terminated;
    }

    let lastWorkerChannel = '';
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      // Inspect channelId from the worker prologue script via FileReaderSync/text? No, sync test uses spy on Blob.
      void blob;
      return 'blob:mock-worker';
    });
    URL.revokeObjectURL = vi.fn();
    const OrigBlob = globalThis.Blob;
    vi.stubGlobal(
      'Blob',
      class extends OrigBlob {
        constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options);
          const text = (parts ?? []).join('');
          const match = /var CHANNEL = "([^"]+)"/.exec(text);
          if (match) lastWorkerChannel = match[1]!;
        }
      },
    );
    vi.stubGlobal('Worker', FakeWorker);

    try {
      const promise = runSandboxedJs({ code: 'console.info("tier2-ok")', timeoutMs: 2000 });
      const iframe = document.body.querySelector('iframe')!;
      const channelId = /var CHANNEL = "([^"]+)"/.exec(iframe.srcdoc)![1]!;

      // Simulate WebKit blocking Worker creation inside opaque iframe.
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'null',
          source: iframe.contentWindow,
          data: { channelId, kind: 'worker-blocked', reason: 'SecurityError' },
        }),
      );

      const result = await promise;
      expect(result.tier).toBe('hardened-worker');
      expect(result.timedOut).toBe(false);
      expect(result.logs.map((l) => l.args)).toEqual([['tier2-ok']]);
      expect(terminated).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('terminates Tier 2 worker when timeoutMs elapses on infinite loop', async () => {
    const terminated = vi.fn();
    class HangingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      postMessage() {}
      terminate = terminated;
    }
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:hang');
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal('Worker', HangingWorker);

    try {
      const promise = runSandboxedJs({ code: 'while (true) {}', timeoutMs: 100 });
      const iframe = document.body.querySelector('iframe')!;
      const channelId = /var CHANNEL = "([^"]+)"/.exec(iframe.srcdoc)![1]!;

      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'null',
          source: iframe.contentWindow,
          data: { channelId, kind: 'worker-blocked', reason: 'SecurityError' },
        }),
      );

      const result = await promise;
      expect(result.tier).toBe('hardened-worker');
      expect(result.timedOut).toBe(true);
      expect(terminated).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('cleans up and rejects with AbortError when signal aborts', async () => {
    const controller = new AbortController();
    const promise = runSandboxedJs({
      code: 'console.log(1)',
      timeoutMs: 5000,
      signal: controller.signal,
    });
    expect(document.body.querySelector('iframe')).not.toBeNull();
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(document.body.querySelector('iframe')).toBeNull();
  });
});
