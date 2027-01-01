export interface ReplayStore {
  claimOnce(key: string, ttlSeconds: number): Promise<boolean>;
  getJson<T>(key: string): Promise<T | null>;
  setJson(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
}

export type ReplayStoreEnv = Record<string, string | undefined>;

export type KvReplayStoreOptions = {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

const DEFAULT_KV_TIMEOUT_MS = 2000;
const MAX_MEMORY_ENTRIES = 10_000;

export class KvReplayStore implements ReplayStore {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: KvReplayStoreOptions) {
    this.url = options.url.replace(/\/+$/, '');
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_KV_TIMEOUT_MS;
  }

  private async runCommand(command: string[]): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(command),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`KV REST request failed with HTTP ${response.status}`);
      }

      const payload = (await response.json()) as { result?: unknown; error?: string };
      if (payload.error) {
        throw new Error(`KV REST command error: ${payload.error}`);
      }
      return payload.result ?? null;
    } finally {
      clearTimeout(timer);
    }
  }

  async claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
    const ttl = Math.max(1, Math.ceil(ttlSeconds));
    const result = await this.runCommand(['SET', key, '1', 'EX', String(ttl), 'NX']);
    return result === 'OK';
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.runCommand(['GET', key]);
    if (typeof raw !== 'string' || !raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const ttl = Math.max(1, Math.ceil(ttlSeconds));
    await this.runCommand(['SET', key, JSON.stringify(value), 'EX', String(ttl)]);
  }

  async delete(key: string): Promise<void> {
    await this.runCommand(['DEL', key]);
  }
}

export class MemoryReplayStore implements ReplayStore {
  private readonly entries = new Map<string, { value: string; expiresAt: number }>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_MEMORY_ENTRIES) {
    this.maxEntries = Math.max(16, maxEntries);
  }

  private prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  async claimOnce(key: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.entries.get(key);
    if (existing && existing.expiresAt > now) {
      return false;
    }
    if (existing) {
      this.entries.delete(key);
    }
    this.prune(now);
    const ttlMs = Math.max(1, Math.ceil(ttlSeconds)) * 1000;
    this.entries.set(key, { value: '1', expiresAt: now + ttlMs });
    return true;
  }

  async getJson<T>(key: string): Promise<T | null> {
    const now = Date.now();
    const existing = this.entries.get(key);
    if (!existing) return null;
    if (existing.expiresAt <= now) {
      this.entries.delete(key);
      return null;
    }
    try {
      return JSON.parse(existing.value) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    const now = Date.now();
    this.entries.delete(key);
    this.prune(now);
    const ttlMs = Math.max(1, Math.ceil(ttlSeconds)) * 1000;
    this.entries.set(key, { value: JSON.stringify(value), expiresAt: now + ttlMs });
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

let warnedMissingKvInProd = false;
let defaultStore: ReplayStore | null = null;
let defaultStoreEnvSignature = '';

function isAuthActiveInEnv(env: ReplayStoreEnv): boolean {
  const botMode = (env.OAW_BOT_AUTH_MODE ?? 'optional').trim().toLowerCase();
  const oauthMode = (env.OAW_OAUTH_MODE ?? 'optional').trim().toLowerCase();
  return botMode !== 'off' || oauthMode !== 'off';
}

export function createReplayStore(
  env: ReplayStoreEnv = process.env,
  fetchImpl?: typeof fetch,
): ReplayStore {
  const kvUrl = env.OAW_KV_REST_URL?.trim();
  const kvToken = env.OAW_KV_REST_TOKEN?.trim();

  if (kvUrl && kvToken) {
    return new KvReplayStore({ url: kvUrl, token: kvToken, fetchImpl });
  }

  if (env.VERCEL_ENV === 'production' && isAuthActiveInEnv(env) && !warnedMissingKvInProd) {
    warnedMissingKvInProd = true;
    console.warn(
      '[oaw/replay-store] OAW_KV_REST_URL / OAW_KV_REST_TOKEN unset in production; falling back to per-isolate MemoryReplayStore.',
    );
  }

  return new MemoryReplayStore();
}

export function getDefaultReplayStore(): ReplayStore {
  const sig = `${process.env.OAW_KV_REST_URL ?? ''}|${process.env.OAW_KV_REST_TOKEN ?? ''}|${process.env.VERCEL_ENV ?? ''}`;
  if (!defaultStore || defaultStoreEnvSignature !== sig) {
    defaultStore = createReplayStore(process.env);
    defaultStoreEnvSignature = sig;
  }
  return defaultStore;
}
