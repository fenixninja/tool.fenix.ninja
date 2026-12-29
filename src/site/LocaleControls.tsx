'use client';

import { useEffect } from 'react';
import { lookupTranslation } from '@/lib/strings';
import { getEsModule, setAppLocale, syncInitialLocale, useAppLocale } from './locale-store';

/** Keeps the client string tables and <html lang> aligned with the browser or saved locale. */
export function LocaleSync() {
  useEffect(() => {
    syncInitialLocale();
  }, []);
  return null;
}

/** Compact EN / ES toggle for the site header. */
export function LocaleToggle({
  switchToEnglish,
  switchToSpanish,
}: {
  switchToEnglish: string;
  switchToSpanish: string;
}) {
  const locale = useAppLocale();
  const next = locale === 'es' ? 'en' : 'es';
  const code = locale === 'es' ? 'ES' : 'EN';
  const label = locale === 'es' ? switchToEnglish : switchToSpanish;

  return (
    <button
      type="button"
      onClick={() => setAppLocale(next)}
      aria-label={`${code} — ${label}`}
      title={label}
      className="flex h-8 shrink-0 press-small items-center justify-center rounded-[8px] border border-line-strong bg-surface px-2 font-mono text-[11px] font-medium text-ink-soft uppercase hover:border-accent-line hover:bg-accent-soft hover:text-ink"
    >
      {code}
    </button>
  );
}

/** Renders a registered translation reactively without passing non-serializable tables from RSC. */
export function T({
  ns,
  k,
  en,
  args,
}: {
  ns: string;
  k: string;
  en: string;
  args?: readonly (string | number)[];
}) {
  const locale = useAppLocale();
  if (locale === 'es') {
    const value = lookupTranslation(ns, k, 'es');
    if (typeof value === 'function') {
      return <>{(value as (...a: readonly (string | number)[]) => string)(...(args ?? []))}</>;
    }
    if (typeof value === 'string') return <>{value}</>;
  }
  return <>{en}</>;
}

/** Renders a translated category field (`name`, `short`, `blurb`) with English fallback. */
export function TCategory({
  id,
  field,
  fallback,
}: {
  id: string;
  field: 'name' | 'short' | 'blurb';
  fallback: string;
}) {
  const locale = useAppLocale();
  if (locale === 'es') {
    const tr = getEsModule()?.spanishCategory(id)?.[field];
    if (tr) return <>{tr}</>;
  }
  return <>{fallback}</>;
}

/** Renders a translated tool field (`title`, `short`) with English fallback. */
export function TTool({
  id,
  field,
  fallback,
}: {
  id: string;
  field: 'title' | 'short';
  fallback: string;
}) {
  const locale = useAppLocale();
  if (locale === 'es') {
    const tr = getEsModule()?.spanishTool(id)?.[field];
    if (tr) return <>{tr}</>;
  }
  return <>{fallback}</>;
}
