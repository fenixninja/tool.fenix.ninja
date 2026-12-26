/**
 * The single source of truth for site identity.
 *
 * Nothing outside this file may hard-code the name, tagline, or URL: import
 * `siteConfig` instead. (`pnpm test` includes a check that fails if the name
 * leaks into other source files.)
 */

function normaliseUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return 'https://tool.fenix.ninja';
  return value.replace(/\/+$/, '');
}

export const siteConfig = {
  /** Product name. */
  name: 'Fenix Ninja Tools',
  /** Maintainer label used in Organization and page attribution metadata. */
  teamName: 'Fenix Ninja',
  /**
   * The name as people write it with this site's domain.
   */
  domainName: 'tool.fenix.ninja',
  /** Schema.org alternateName: only names this site is actually known by. */
  alternateNames: ['tool.fenix.ninja', 'Fenix Ninja Tools'] as readonly string[],
  /**
   * Removed in Fenix Ninja build.
   */
  namesake: undefined as { name: string; domain: string; url: string; creator: string } | undefined,
  /** One sentence for structured data descriptions when `namesake` is set. */
  independenceNote: undefined as string | undefined,
  /**
   * External repository link disabled for personal brand deployment.
   */
  repoUrl: undefined as string | undefined,
  /** Verified external profile URLs for Organization.sameAs. */
  sameAs: ['https://fenix.ninja'] as readonly string[],
  /** Short line shown next to the name, in the default title, and on social cards. */
  tagline: 'Local browser tools, zero uploads',
  /** One-sentence pitch used for meta descriptions and the manifest. */
  description:
    'A private toolbox for PDFs, images, audio, video, code, data and text. Every tool runs in your browser, so your files never leave your device.',
  /** Canonical base URL, no trailing slash. Set with NEXT_PUBLIC_SITE_URL. */
  url: normaliseUrl(process.env.NEXT_PUBLIC_SITE_URL),
  /**
   * Indexing is OFF unless NEXT_PUBLIC_ALLOW_INDEXING is exactly "true".
   * Off => `noindex, nofollow` robots meta and a disallow-all robots.txt.
   */
  allowIndexing: process.env.NEXT_PUBLIC_ALLOW_INDEXING === 'true',
  /**
   * Page-view counting is compiled in only when NEXT_PUBLIC_ANALYTICS is
   * exactly "true". next.config.ts sets it for production builds on Vercel
   * and nowhere else; see `analyticsFlag` there.
   */
  analytics: process.env.NEXT_PUBLIC_ANALYTICS === 'true',
  /** BCP 47 language tag for <html lang> and Open Graph locale. */
  locale: 'en',
  /**
   * Prefix for localStorage keys. Deliberately independent of the product name
   * so a rename does not orphan people's favorites and settings.
   */
  storagePrefix: 'toolbox',
} as const;

export type SiteConfig = typeof siteConfig;

/** Absolute URL for a site path such as `/code/json-formatter/`. */
export function absoluteUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${siteConfig.url}${clean}`;
}
