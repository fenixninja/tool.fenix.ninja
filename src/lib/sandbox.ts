/**
 * Isolated JavaScript execution helper for `flags.sandbox` tools
 * (`code/javascript-playground`).
 *
 * Two-tier cross-browser isolation without dynamic code evaluation:
 *  1. Tier 1 (Chromium & Firefox): hidden `<iframe sandbox="allow-scripts">`
 *     (opaque `'null'` origin, strict CSP with `connect-src 'none'`) spawning
 *     a `blob:` dedicated Worker, terminated on completion or `timeoutMs`.
 *  2. Tier 2 (WebKit fallback): when Tier 1 raises `SecurityError` creating a
 *     `blob:` Worker inside a `null`-origin iframe, falls back to a hardened
 *     `blob:` Worker that locks down same-origin APIs (`indexedDB`, `caches`,
 *     `BroadcastChannel`, `RTCPeerConnection`, `webkitRTCPeerConnection`,
 *     `WebTransport`, `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
 *     `importScripts`, `navigator.locks`, `navigator.sendBeacon`,
 *     `navigator.serviceWorker`) via non-configurable `Object.defineProperty`
 *     before running user code in strict mode and terminating at `timeoutMs`.
 *  3. MV3 extension pages (`chrome-extension:`): routes execution through the
 *     manifest `"sandbox"` page `ext-sandbox.html`.
 */
import { abortError } from './errors';
import { code } from './strings';
import { s as errorStrings } from '@/strings/errors';

export const DEFAULT_SANDBOX_TIMEOUT_MS = 3000;
export const MIN_SANDBOX_TIMEOUT_MS = 100;
export const MAX_SANDBOX_TIMEOUT_MS = 10_000;

export type SandboxedConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'table' | 'dir';

export type SandboxedConsoleEntry = {
  level: SandboxedConsoleLevel;
  args: string[];
  timestampMs: number;
};

export type RunSandboxedJsOptions = {
  code: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onConsole?: (entry: SandboxedConsoleEntry) => void;
};

export type RunSandboxedJsError = {
  name: string;
  message: string;
  stack?: string;
};

export type SandboxTier = 'iframe-worker' | 'hardened-worker' | 'ext-sandbox';

export type RunSandboxedJsResult = {
  logs: SandboxedConsoleEntry[];
  durationMs: number;
  timedOut: boolean;
  error?: RunSandboxedJsError;
  tier: SandboxTier;
};

export const LOCKED_GLOBAL_APIS =
  code`indexedDB caches BroadcastChannel RTCPeerConnection webkitRTCPeerConnection WebTransport fetch XMLHttpRequest WebSocket EventSource importScripts Worker SharedWorker localStorage sessionStorage`.split(
    ' ',
  );

export const LOCKED_NAVIGATOR_APIS = code`locks sendBeacon serviceWorker storage`.split(' ');

export const TIER1_IFRAME_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none';";

export function clampSandboxTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) return DEFAULT_SANDBOX_TIMEOUT_MS;
  return Math.min(MAX_SANDBOX_TIMEOUT_MS, Math.max(MIN_SANDBOX_TIMEOUT_MS, Math.round(timeoutMs)));
}

function createChannelId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isChromeExtensionPage(): boolean {
  return typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
}

function getExtSandboxUrl(): string {
  const chromeGlobal = (
    globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } }
  ).chrome;
  return chromeGlobal?.runtime?.getURL?.('ext-sandbox.html') ?? '/ext-sandbox.html';
}

/**
 * Generates the self-contained worker prologue script. User code is loaded as a
 * separate `blob:` script via the captured `_importScripts` closure after all
 * network/storage APIs on `self`/`globalThis` and `navigator` are locked down.
 */
export function buildSandboxedWorkerScript(channelId: string): string {
  const idLit = JSON.stringify(channelId);
  const globalListLit = JSON.stringify(LOCKED_GLOBAL_APIS);
  const navListLit = JSON.stringify(LOCKED_NAVIGATOR_APIS);

  return code`(function () {
  'use strict';
  var CHANNEL = ${idLit};
  var _post = self.postMessage.bind(self);
  var _importScripts = self.importScripts.bind(self);
  var _Blob = self.Blob;
  var _createObjectURL = URL.createObjectURL.bind(URL);
  var _revokeObjectURL = URL.revokeObjectURL.bind(URL);
  var _setTimeout = self.setTimeout.bind(self);
  var _Promise = self.Promise;
  var _defineProperty = Object.defineProperty;
  var _now = Date.now.bind(Date);
  var _startedAt = _now();
  var _donePosted = false;

  function lockProp(target, prop) {
    if (!target) return;
    try {
      _defineProperty(target, prop, {
        value: undefined,
        configurable: false,
        writable: false
      });
    } catch (_e) {}
  }

  var globalsToLock = ${globalListLit};
  for (var i = 0; i < globalsToLock.length; i += 1) {
    lockProp(self, globalsToLock[i]);
    if (typeof globalThis !== 'undefined' && globalThis !== self) {
      lockProp(globalThis, globalsToLock[i]);
    }
  }
  if (typeof navigator !== 'undefined') {
    var navToLock = ${navListLit};
    for (var j = 0; j < navToLock.length; j += 1) {
      lockProp(navigator, navToLock[j]);
    }
  }

  function formatArg(val, depth, seen) {
    if (val === undefined) return 'undefined';
    if (val === null) return 'null';
    var t = typeof val;
    if (t === 'string') return val.length > 4096 ? val.slice(0, 4096) + '...' : val;
    if (t === 'number' || t === 'boolean' || t === 'bigint') return String(val);
    if (t === 'symbol') return String(val);
    if (t === 'function') return '[Function' + (val.name ? ': ' + val.name : '') + ']';
    if (val instanceof Error) {
      return val.name + ': ' + val.message;
    }
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? 'Invalid Date' : val.toISOString();
    }
    if (val instanceof RegExp) return String(val);
    if (depth >= 4) return Array.isArray(val) ? '[Array]' : '[Object]';
    if (seen.has(val)) return '[Circular]';
    seen.add(val);
    try {
      if (Array.isArray(val)) {
        var len = Math.min(val.length, 50);
        var items = [];
        for (var k = 0; k < len; k += 1) items.push(formatArg(val[k], depth + 1, seen));
        if (val.length > 50) items.push('...(' + (val.length - 50) + ' more)');
        return '[' + items.join(', ') + ']';
      }
      var keys = Object.keys(val);
      var kLen = Math.min(keys.length, 50);
      var pairs = [];
      for (var m = 0; m < kLen; m += 1) {
        var key = keys[m];
        pairs.push(key + ': ' + formatArg(val[key], depth + 1, seen));
      }
      if (keys.length > 50) pairs.push('...(' + (keys.length - 50) + ' more)');
      return '{ ' + pairs.join(', ') + ' }';
    } catch (_e) {
      return '[Unserializable]';
    } finally {
      seen.delete(val);
    }
  }

  function emitConsole(level, rawArgs) {
    var args = [];
    for (var i = 0; i < rawArgs.length; i += 1) {
      args.push(formatArg(rawArgs[i], 0, new WeakSet()));
    }
    _post({
      channelId: CHANNEL,
      kind: 'console',
      level: level,
      args: args,
      timestampMs: Math.max(0, _now() - _startedAt)
    });
  }

  function toErrorPayload(err) {
    if (err instanceof Error) {
      return {
        name: err.name || 'Error',
        message: err.message || String(err),
        stack: typeof err.stack === 'string' ? err.stack : undefined
      };
    }
    return { name: 'Error', message: String(err) };
  }

  function finish(err) {
    if (_donePosted) return;
    _donePosted = true;
    _post({
      channelId: CHANNEL,
      kind: 'done',
      error: err ? toErrorPayload(err) : undefined
    });
  }

  var levels = ['log', 'info', 'warn', 'error', 'table', 'dir'];
  for (var idx = 0; idx < levels.length; idx += 1) {
    (function (lvl) {
      self.console[lvl] = function () {
        emitConsole(lvl, arguments);
      };
    })(levels[idx]);
  }

  self.addEventListener('error', function (event) {
    event.preventDefault();
    finish(event.error || new Error(event.message || 'Runtime error'));
  });

  self.addEventListener('unhandledrejection', function (event) {
    event.preventDefault();
    finish(event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
  });

  self.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.channelId !== CHANNEL || data.type !== 'run') return;
    var userSource = "'use strict';" + String(data.code || '');
    var userUrl = _createObjectURL(new _Blob([userSource], { type: 'text/javascript' }));
    try {
      _importScripts(userUrl);
    } catch (err) {
      _revokeObjectURL(userUrl);
      finish(err);
      return;
    }
    _revokeObjectURL(userUrl);
    _Promise.resolve().then(function () {
      _setTimeout(function () {
        finish();
      }, 0);
    });
  });

  _post({ channelId: CHANNEL, kind: 'ready' });
})();`;
}

/**
 * Generates the Tier 1 opaque-origin `srcdoc` HTML document that spawns a `blob:`
 * Worker inside `<iframe sandbox="allow-scripts">` and relays messages to parent.
 */
export function buildTier1IframeHtml(channelId: string): string {
  const idLit = JSON.stringify(channelId);
  const workerScriptLit = JSON.stringify(buildSandboxedWorkerScript(channelId));

  return code`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${TIER1_IFRAME_CSP}">
</head>
<body>
<script>
(function () {
  'use strict';
  var CHANNEL = ${idLit};
  var WORKER_SCRIPT = ${workerScriptLit};
  var worker = null;
  var workerUrl = null;
  var workerReady = false;
  var pendingCode = null;
  var blockedReported = false;

  function notifyBlocked(reason) {
    if (blockedReported) return;
    blockedReported = true;
    if (worker) { try { worker.terminate(); } catch (_e) {} worker = null; }
    if (workerUrl) { try { URL.revokeObjectURL(workerUrl); } catch (_e) {} workerUrl = null; }
    parent.postMessage({ channelId: CHANNEL, kind: 'worker-blocked', reason: String(reason || '') }, '*');
  }

  try {
    workerUrl = URL.createObjectURL(new Blob([WORKER_SCRIPT], { type: 'text/javascript' }));
    worker = new Worker(workerUrl);
  } catch (err) {
    notifyBlocked(err && err.message ? err.message : err);
    return;
  }

  worker.onmessage = function (event) {
    var msg = event.data;
    if (!msg || msg.channelId !== CHANNEL) return;
    if (msg.kind === 'ready') {
      workerReady = true;
      if (workerUrl) { URL.revokeObjectURL(workerUrl); workerUrl = null; }
      if (pendingCode !== null) {
        worker.postMessage({ channelId: CHANNEL, type: 'run', code: pendingCode });
        pendingCode = null;
      }
      return;
    }
    if (msg.kind === 'done') {
      if (worker) { worker.terminate(); worker = null; }
    }
    parent.postMessage(msg, '*');
  };

  worker.onerror = function (event) {
    if (!workerReady) {
      if (event && event.preventDefault) event.preventDefault();
      notifyBlocked(event && event.message ? event.message : 'Worker blocked');
      return;
    }
    if (event && event.preventDefault) event.preventDefault();
    parent.postMessage({
      channelId: CHANNEL,
      kind: 'done',
      error: { name: 'Error', message: (event && event.message) || 'Worker error' }
    }, '*');
  };

  window.addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (!data || data.channelId !== CHANNEL) return;
    if (data.type === 'run') {
      if (workerReady && worker) {
        worker.postMessage({ channelId: CHANNEL, type: 'run', code: data.code });
      } else {
        pendingCode = data.code;
      }
    } else if (data.type === 'terminate') {
      if (worker) { worker.terminate(); worker = null; }
      if (workerUrl) { URL.revokeObjectURL(workerUrl); workerUrl = null; }
    }
  });

  parent.postMessage({ channelId: CHANNEL, kind: 'iframe-ready' }, '*');
})();
</script>
</body>
</html>`;
}

function normalizeConsoleLevel(value: unknown): SandboxedConsoleLevel {
  switch (value) {
    case 'info':
    case 'warn':
    case 'error':
    case 'table':
    case 'dir':
      return value;
    default:
      return 'log';
  }
}

function normalizeError(raw: unknown): RunSandboxedJsError | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  return {
    name: typeof record.name === 'string' ? record.name : 'Error',
    message: typeof record.message === 'string' ? record.message : errorStrings.unexpected,
    ...(typeof record.stack === 'string' ? { stack: record.stack } : {}),
  };
}

function runTier1IframeWorker(
  source: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  onConsole: ((entry: SandboxedConsoleEntry) => void) | undefined,
): Promise<
  { status: 'completed'; result: RunSandboxedJsResult } | { status: 'blocked'; reason: string }
> {
  return new Promise((resolve, reject) => {
    const channelId = createChannelId();
    const logs: SandboxedConsoleEntry[] = [];
    const startedAt = performance.now();

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';
    iframe.srcdoc = buildTier1IframeHtml(channelId);

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      window.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
      try {
        iframe.contentWindow?.postMessage({ channelId, type: 'terminate' }, '*');
      } catch {
        // Ignore if iframe already detached.
      }
      iframe.remove();
    };

    const finishCompleted = (timedOut: boolean, error?: RunSandboxedJsError) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        status: 'completed',
        result: {
          logs,
          durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
          timedOut,
          ...(error ? { error } : {}),
          tier: 'iframe-worker',
        },
      });
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      if (event.origin !== 'null') return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const msg = data as Record<string, unknown>;
      if (msg.channelId !== channelId) return;

      if (msg.kind === 'iframe-ready') {
        iframe.contentWindow?.postMessage({ channelId, type: 'run', code: source }, '*');
        return;
      }
      if (msg.kind === 'worker-blocked') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ status: 'blocked', reason: String(msg.reason ?? '') });
        return;
      }
      if (msg.kind === 'console') {
        const entry: SandboxedConsoleEntry = {
          level: normalizeConsoleLevel(msg.level),
          args: Array.isArray(msg.args) ? msg.args.map((a) => String(a)) : [],
          timestampMs:
            typeof msg.timestampMs === 'number'
              ? msg.timestampMs
              : Math.max(0, Math.round(performance.now() - startedAt)),
        };
        logs.push(entry);
        onConsole?.(entry);
        return;
      }
      if (msg.kind === 'done') {
        finishCompleted(false, normalizeError(msg.error));
      }
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    window.addEventListener('message', onMessage);

    timer = setTimeout(() => {
      finishCompleted(true);
    }, timeoutMs);

    document.body.appendChild(iframe);
  });
}

function runTier2HardenedWorker(
  source: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  onConsole: ((entry: SandboxedConsoleEntry) => void) | undefined,
): Promise<RunSandboxedJsResult> {
  return new Promise((resolve, reject) => {
    const channelId = createChannelId();
    const logs: SandboxedConsoleEntry[] = [];
    const startedAt = performance.now();

    const blob = new Blob([buildSandboxedWorkerScript(channelId)], { type: 'text/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    let worker: Worker;
    try {
      worker = new Worker(workerUrl);
    } catch (cause) {
      URL.revokeObjectURL(workerUrl);
      reject(cause instanceof Error ? cause : new Error(String(cause)));
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
    };

    const finish = (timedOut: boolean, error?: RunSandboxedJsError) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        logs,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        timedOut,
        ...(error ? { error } : {}),
        tier: 'hardened-worker',
      });
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const msg = data as Record<string, unknown>;
      if (msg.channelId !== channelId) return;

      if (msg.kind === 'ready') {
        URL.revokeObjectURL(workerUrl);
        worker.postMessage({ channelId, type: 'run', code: source });
        return;
      }
      if (msg.kind === 'console') {
        const entry: SandboxedConsoleEntry = {
          level: normalizeConsoleLevel(msg.level),
          args: Array.isArray(msg.args) ? msg.args.map((a) => String(a)) : [],
          timestampMs:
            typeof msg.timestampMs === 'number'
              ? msg.timestampMs
              : Math.max(0, Math.round(performance.now() - startedAt)),
        };
        logs.push(entry);
        onConsole?.(entry);
        return;
      }
      if (msg.kind === 'done') {
        finish(false, normalizeError(msg.error));
      }
    };

    worker.onerror = (event) => {
      event.preventDefault();
      finish(false, { name: 'Error', message: event.message || errorStrings.unexpected });
    };

    timer = setTimeout(() => {
      finish(true);
    }, timeoutMs);
  });
}

function runExtSandboxPage(
  source: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  onConsole: ((entry: SandboxedConsoleEntry) => void) | undefined,
): Promise<RunSandboxedJsResult> {
  return new Promise((resolve, reject) => {
    const channelId = createChannelId();
    const logs: SandboxedConsoleEntry[] = [];
    const startedAt = performance.now();

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';
    iframe.src = getExtSandboxUrl();

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      window.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
      iframe.remove();
    };

    const finish = (timedOut: boolean, error?: RunSandboxedJsError) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        logs,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        timedOut,
        ...(error ? { error } : {}),
        tier: 'ext-sandbox',
      });
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow) return;
      if (event.origin !== 'null') return;
      const data = event.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      const msg = data as Record<string, unknown>;
      if (msg.channelId !== channelId) return;

      if (msg.kind === 'console') {
        const entry: SandboxedConsoleEntry = {
          level: normalizeConsoleLevel(msg.level),
          args: Array.isArray(msg.args) ? msg.args.map((a) => String(a)) : [],
          timestampMs:
            typeof msg.timestampMs === 'number'
              ? msg.timestampMs
              : Math.max(0, Math.round(performance.now() - startedAt)),
        };
        logs.push(entry);
        onConsole?.(entry);
        return;
      }
      if (msg.kind === 'done') {
        finish(false, normalizeError(msg.error));
      }
    };

    iframe.addEventListener(
      'load',
      () => {
        iframe.contentWindow?.postMessage(
          { type: 'sandbox-js', channelId, code: source, timeoutMs },
          '*',
        );
      },
      { once: true },
    );

    signal?.addEventListener('abort', onAbort, { once: true });
    window.addEventListener('message', onMessage);

    timer = setTimeout(() => {
      finish(true);
    }, timeoutMs + 100);

    document.body.appendChild(iframe);
  });
}

/**
 * Runs untrusted JS code in an isolated context with a strict execution timeout.
 * Uses Tier 1 (`<iframe sandbox="allow-scripts">` + `blob:` Worker) and
 * automatically falls back to Tier 2 (hardened `blob:` Worker) on WebKit when
 * Worker creation in opaque-origin iframes throws `SecurityError`.
 */
export async function runSandboxedJs(
  options: RunSandboxedJsOptions,
): Promise<RunSandboxedJsResult> {
  if (options.signal?.aborted) throw abortError();
  if (typeof document === 'undefined') {
    throw new Error('runSandboxedJs requires a browser DOM environment.');
  }

  const timeoutMs = clampSandboxTimeoutMs(options.timeoutMs);

  if (isChromeExtensionPage()) {
    return runExtSandboxPage(options.code, timeoutMs, options.signal, options.onConsole);
  }

  const tier1 = await runTier1IframeWorker(
    options.code,
    timeoutMs,
    options.signal,
    options.onConsole,
  );
  if (tier1.status === 'completed') return tier1.result;

  if (options.signal?.aborted) throw abortError();
  return runTier2HardenedWorker(options.code, timeoutMs, options.signal, options.onConsole);
}
