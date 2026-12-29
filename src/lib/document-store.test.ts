// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocumentStore } from './document-store';
import { clearAllSiteStorage } from './storage';

describe('createDocumentStore', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses the toolbox.docs.<toolId> key prefix and is cleared by clearAllSiteStorage', () => {
    const store = createDocumentStore('code/http-client', [] as { id: string }[]);
    expect(store.key).toBe('toolbox.docs.code/http-client');

    expect(store.set([{ id: 'req-1' }])).toBe(true);
    expect(window.localStorage.getItem('toolbox.docs.code/http-client')).toBe('[{"id":"req-1"}]');

    clearAllSiteStorage();
    expect(store.get()).toEqual([]);
    expect(window.localStorage.getItem('toolbox.docs.code/http-client')).toBeNull();
  });

  it('bounds array entry count to maxEntries', () => {
    const store = createDocumentStore(
      'code/http-client',
      [] as number[],
      (v) => (Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number') : []),
      { maxEntries: 3 },
    );

    expect(store.set([1, 2, 3, 4, 5])).toBe(true);
    expect(store.get()).toEqual([1, 2, 3]);
  });

  it('bounds array byte size to maxBytes by dropping oldest trailing entries', () => {
    const store = createDocumentStore<string[]>('notes', [], undefined, {
      maxEntries: 50,
      maxBytes: 256,
    });

    const items = Array.from({ length: 10 }, (_, idx) => `${idx}-${'x'.repeat(30)}`);
    expect(store.set(items)).toBe(true);
    expect(store.byteSize()).toBeLessThanOrEqual(256);
    expect(store.get().length).toBeGreaterThan(0);
    expect(store.get().length).toBeLessThan(10);
  });

  it('refuses oversized non-array documents without corrupting existing state', () => {
    const store = createDocumentStore('draft', { text: '' }, undefined, { maxBytes: 256 });
    expect(store.set({ text: 'ok' })).toBe(true);
    expect(store.set({ text: 'a'.repeat(500) })).toBe(false);
    expect(store.get()).toEqual({ text: 'ok' });
  });

  it('supports exportJson() and clear()', () => {
    const store = createDocumentStore('sample', { count: 1 });
    store.set({ count: 42 });
    expect(JSON.parse(store.exportJson())).toEqual({ count: 42 });
    expect(store.exportJson(false)).toBe('{"count":42}');

    store.clear();
    expect(store.get()).toEqual({ count: 1 });
  });
});
