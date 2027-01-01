const SKIP_PREFIXES = [
  '/api/',
  '/mcp/',
  '/a2a/',
  '/oauth/',
  '/_next/',
  '/_md/',
  '/schemas/',
  '/networks/',
  '/.well-known/',
  '/vendor/',
  '/_vercel/',
  '/_reports/',
] as const;

const SKIP_EXACT = new Set(['/mcp', '/a2a', '/oauth']);

const FILE_EXTENSION_RE = /\.[a-z0-9]+$/i;

function parseQuality(params: string[]): number {
  for (const param of params) {
    const [rawKey, rawValue] = param.split('=', 2);
    if (rawKey?.trim().toLowerCase() === 'q') {
      const parsed = Number.parseFloat((rawValue ?? '').trim());
      if (!Number.isFinite(parsed)) return 0;
      return Math.max(0, Math.min(1, parsed));
    }
  }
  return 1;
}

export function prefersMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  let qMarkdown = -1;
  let qHtml = 0;

  for (const entry of acceptHeader.split(',')) {
    const parts = entry.split(';').map((part) => part.trim());
    const mediaType = (parts[0] ?? '').toLowerCase();
    if (!mediaType) continue;
    const q = parseQuality(parts.slice(1));

    if (mediaType === 'text/markdown') {
      if (q > qMarkdown) qMarkdown = q;
    } else if (mediaType === 'text/html' || mediaType === 'application/xhtml+xml') {
      if (q > qHtml) qHtml = q;
    }
  }

  return qMarkdown > 0 && qMarkdown >= qHtml;
}

export function shouldNegotiateMarkdown(pathname: string): boolean {
  if (SKIP_EXACT.has(pathname)) return false;
  for (const prefix of SKIP_PREFIXES) {
    if (pathname.startsWith(prefix)) return false;
  }
  if (FILE_EXTENSION_RE.test(pathname)) return false;
  return true;
}

export default function middleware(request: Request): Response | undefined {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return undefined;

  const url = new URL(request.url);
  const { pathname } = url;

  if (!shouldNegotiateMarkdown(pathname)) return undefined;
  if (!prefersMarkdown(request.headers.get('accept'))) return undefined;

  const cleanPath = pathname.endsWith('/') ? pathname : `${pathname}/`;
  const rewriteUrl = new URL(`/_md${cleanPath}index.md`, url.origin);

  return new Response(null, {
    headers: {
      'x-middleware-rewrite': rewriteUrl.toString(),
      Vary: 'Accept',
      'Content-Signal': 'search=yes, ai-input=yes, ai-train=no',
    },
  });
}
