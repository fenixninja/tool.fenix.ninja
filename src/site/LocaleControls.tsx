'use client';

import { useEffect } from 'react';
import { spanishCategory, spanishTool } from '@/i18n/register-es';
import type { StringTable } from '@/lib/strings';
import { s as headerStrings } from '@/strings/site/header';
import { setAppLocale, syncInitialLocale, useAppLocale } from './locale-store';

/** Keeps the client string tables and <html lang> aligned with the browser or saved locale. */
export function LocaleSync() {
  useEffect(() => {
    syncInitialLocale();
  }, []);
  return null;
}

/** Compact EN / ES toggle for the site header. */
export function LocaleToggle() {
  const locale = useAppLocale();
  const next = locale === 'es' ? 'en' : 'es';
  const label = locale === 'es' ? headerStrings.switchToEnglish : headerStrings.switchToSpanish;

  return (
    <button
      type="button"
      onClick={() => setAppLocale(next)}
      aria-label={label}
      title={label}
      className="flex h-8 shrink-0 press-small items-center justify-center rounded-[8px] border border-line-strong bg-surface px-2 font-mono text-[11px] font-medium text-ink-soft uppercase hover:border-accent-line hover:bg-accent-soft hover:text-ink"
    >
      {locale === 'es' ? 'ES' : 'EN'}
    </button>
  );
}

/** Renders a string from a `defineStrings` table reactively without hydration mismatch. */
export function T<TTable extends StringTable>({
  table,
  k,
  args,
}: {
  table: TTable;
  k: keyof TTable;
  args?: unknown[];
}) {
  useAppLocale();
  const value = table[k];
  const text =
    typeof value === 'function' ? (value as (...a: unknown[]) => string)(...(args ?? [])) : value;
  return <>{String(text ?? '')}</>;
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
    const tr = spanishCategory(id)?.[field];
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
    const tr = spanishTool(id)?.[field];
    if (tr) return <>{tr}</>;
  }
  return <>{fallback}</>;
}
