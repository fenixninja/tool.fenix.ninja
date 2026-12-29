/**
 * Bounded per-tool document persistence layered on `src/lib/storage.ts`.
 *
 * All keys use the `'docs.'` sub-prefix (`toolbox.docs.<toolId>`), so
 * Settings -> "Erase local data" (`clearAllSiteStorage()`) automatically clears
 * every tool's persisted documents.
 */
import { createStore, type Store } from './storage';
import { code } from './strings';

export const DEFAULT_MAX_DOCUMENT_ENTRIES = 100;
export const DEFAULT_MAX_DOCUMENT_BYTES = 512 * 1024;

export type DocumentStoreOptions = {
  /** Maximum items kept when the stored value is an array. Default 100. */
  maxEntries?: number;
  /** Maximum UTF-8 serialized JSON byte size. Default 512 KiB. */
  maxBytes?: number;
};

export type DocumentStore<T> = Store<T> & {
  /** Serialises the current document or list as JSON for user export. */
  exportJson(pretty?: boolean): string;
  /** UTF-8 byte length of the current JSON representation. */
  byteSize(): number;
};

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function normalizeToolId(toolId: string): string {
  const trimmed = toolId.trim().replace(/^docs\./, '');
  if (!trimmed) throw new Error('createDocumentStore: toolId must not be empty');
  return trimmed;
}

function enforceBounds<T>(
  value: T,
  fallback: T,
  maxEntries: number,
  maxBytes: number,
): { value: T; overflowed: boolean } {
  if (Array.isArray(value)) {
    let items = value.slice(0, maxEntries);
    while (items.length > 0 && utf8ByteLength(JSON.stringify(items)) > maxBytes) {
      items = items.slice(0, items.length - 1);
    }
    return { value: items as unknown as T, overflowed: false };
  }
  const size = utf8ByteLength(JSON.stringify(value));
  if (size > maxBytes) {
    return { value: fallback, overflowed: true };
  }
  return { value, overflowed: false };
}

/**
 * Creates a persistent store under `toolbox.docs.<toolId>` with entry-count
 * and byte-size bounds, JSON export, and full integration with `clearAllSiteStorage()`.
 */
export function createDocumentStore<T>(
  toolId: string,
  fallback: T,
  validate: (value: unknown) => T = (value) => value as T,
  options: DocumentStoreOptions = {},
): DocumentStore<T> {
  const id = normalizeToolId(toolId);
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_MAX_DOCUMENT_ENTRIES));
  const maxBytes = Math.max(256, Math.floor(options.maxBytes ?? DEFAULT_MAX_DOCUMENT_BYTES));

  const boundedValidate = (raw: unknown): T => {
    const validated = validate(raw);
    return enforceBounds(validated, fallback, maxEntries, maxBytes).value;
  };

  const base = createStore<T>(code`docs.${id}`, fallback, boundedValidate);

  return {
    key: base.key,
    get: base.get,
    set(next) {
      const resolved = typeof next === 'function' ? (next as (current: T) => T)(base.get()) : next;
      const validated = validate(resolved);
      const bounded = enforceBounds(validated, fallback, maxEntries, maxBytes);
      if (bounded.overflowed) return false;
      return base.set(bounded.value);
    },
    clear: base.clear,
    subscribe: base.subscribe,
    getServerSnapshot: base.getServerSnapshot,
    exportJson(pretty = true) {
      return JSON.stringify(base.get(), null, pretty ? 2 : undefined);
    },
    byteSize() {
      return utf8ByteLength(JSON.stringify(base.get()));
    },
  };
}
