import {
  lookupTranslation,
  registerStrings,
  setLocale,
  type StringTable,
  type StringValue,
  type Translation,
} from '@/lib/strings';
import esData from './es.json';

type EsJson = {
  site: Record<string, Record<string, string>>;
  categories: Record<string, { name?: string; short?: string; blurb?: string }>;
  tools: Record<string, { title?: string; short?: string }>;
};

const es = esData as EsJson;

let registered = false;

/**
 * Converts `{placeholder}` template strings from `es.json` into functions so
 * `defineStrings` tables that take arguments work seamlessly in Spanish.
 */
function buildTranslation(entries: Record<string, string>): Translation<StringTable> {
  const out: Record<string, StringValue> = {};
  for (const [key, value] of Object.entries(entries)) {
    const placeholders = [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)];
    if (placeholders.length === 0) {
      out[key] = value;
    } else {
      const names = [...new Set(placeholders.map((m) => m[1]))];
      out[key] = ((...args: unknown[]) =>
        value.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) => {
          const index = names.indexOf(name);
          return index >= 0 && args[index] !== undefined ? String(args[index]) : '';
        })) as StringValue;
    }
  }
  return out as Translation<StringTable>;
}

/** Registers every Spanish site string table once. */
export function registerSpanishStrings(): void {
  if (registered) return;
  registered = true;
  for (const [namespace, entries] of Object.entries(es.site)) {
    registerStrings(namespace, 'es', buildTranslation(entries));
  }
}

export function spanishCategory(
  id: string,
): { name?: string; short?: string; blurb?: string } | undefined {
  return es.categories[id];
}

export function spanishTool(id: string): { title?: string; short?: string } | undefined {
  return es.tools[id];
}

export function setStringsLocale(locale: 'en' | 'es'): void {
  setLocale(locale);
}

export function spanishSiteString(ns: string, k: string): StringValue | undefined {
  return lookupTranslation(ns, k, 'es');
}
