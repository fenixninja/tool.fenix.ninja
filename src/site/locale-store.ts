'use client';

import { useSyncExternalStore } from 'react';
import { registerSpanishStrings } from '@/i18n/register-es';
import { storageKey } from '@/lib/storage';
import { setLocale } from '@/lib/strings';

export type AppLocale = 'en' | 'es';

const LOCALE_KEY = storageKey('locale');
const listeners = new Set<() => void>();
let current: AppLocale = 'en';

export function detectBrowserLocale(): AppLocale {
  if (typeof navigator === 'undefined') return 'en';
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language || 'en'];
  return langs.some((lang) => /^(es|ca|gl|eu)\b/i.test(String(lang))) ? 'es' : 'en';
}

function readInitialLocale(): AppLocale {
  if (typeof document === 'undefined') return 'en';
  const attr = document.documentElement.dataset.locale;
  if (attr === 'es' || attr === 'en') return attr;
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (saved === 'es' || saved === 'en') return saved;
  } catch {
    // Ignore storage errors in private browsing.
  }
  return detectBrowserLocale();
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function syncInitialLocale(): void {
  registerSpanishStrings();
  const resolved = readInitialLocale();
  current = resolved;
  setLocale(resolved);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.locale = resolved;
    document.documentElement.lang = resolved;
  }
  emit();
}

export function setAppLocale(next: AppLocale): void {
  registerSpanishStrings();
  current = next;
  setLocale(next);
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.locale = next;
    document.documentElement.lang = next;
  }
  try {
    localStorage.setItem(LOCALE_KEY, next);
  } catch {
    // Ignore storage errors in private browsing.
  }
  emit();
}

export function useAppLocale(): AppLocale {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => 'en',
  );
}
