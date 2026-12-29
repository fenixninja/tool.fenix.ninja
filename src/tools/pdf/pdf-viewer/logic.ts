import { s } from './strings';

export const ZOOM_STEPS = [50, 75, 100, 125, 150, 200] as const;
export type Zoom = 'fit' | number;
export type Rotation = 0 | 90 | 180 | 270;

export type TextItemLike = { str?: string; hasEOL?: boolean };

export type SearchMatch = {
  id: string;
  page: number;
  index: number;
  before: string;
  match: string;
  after: string;
};

export type RawOutlineNode = {
  title?: string | null;
  dest?: unknown;
  url?: string | null;
  items?: readonly RawOutlineNode[] | null;
};

export type OutlineEntry = {
  id: string;
  title: string;
  depth: number;
  page: number | null;
  url: string | null;
};

export const MAX_OUTLINE_ITEMS = 2000;
export const MAX_OUTLINE_DEPTH = 16;
export const MAX_SEARCH_MATCHES = 500;

/** Clamps a 1-based page number to `[1, pageCount]`. */
export function clampPage(page: number, pageCount: number): number {
  const total = Math.max(1, Math.floor(pageCount));
  if (!Number.isFinite(page)) return 1;
  return Math.min(total, Math.max(1, Math.floor(page)));
}

/** Rotates display orientation 90° clockwise. */
export function rotateClockwise(current: Rotation): Rotation {
  return ((current + 90) % 360) as Rotation;
}

/** Rotates display orientation 90° counter-clockwise. */
export function rotateCounterClockwise(current: Rotation): Rotation {
  return ((current + 270) % 360) as Rotation;
}

/** Target pixel width of the page stage given zoom mode, page width (pt), and container width (px). */
export function stageWidth(zoom: Zoom, pageWidth: number, containerWidth: number): number {
  const safePageWidth = Math.max(1, pageWidth);
  const available = Math.max(240, containerWidth > 0 ? containerWidth : 720);
  if (zoom === 'fit') {
    return Math.round(Math.min(available, Math.max(320, available)));
  }
  return Math.max(120, Math.round((safePageWidth * zoom) / 100));
}

/** Computes displayed zoom percentage from stage width and unscaled page width. */
export function zoomPercent(width: number, pageWidth: number): number {
  const safePageWidth = Math.max(1, pageWidth);
  return Math.max(10, Math.round((width / safePageWidth) * 100));
}

/** Steps up or down to the next discrete zoom preset. */
export function stepZoom(currentPercent: number, delta: -1 | 1): number {
  if (delta > 0) {
    const next = ZOOM_STEPS.find((step) => step > currentPercent + 2);
    return next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 200;
  }
  const reversed = [...ZOOM_STEPS].reverse();
  const prev = reversed.find((step) => step < currentPercent - 2);
  return prev ?? ZOOM_STEPS[0] ?? 50;
}

/** Joins pdf.js `getTextContent().items` into readable plain text per page. */
export function joinPageText(items: readonly TextItemLike[]): string {
  let out = '';
  for (const item of items) {
    const str = typeof item.str === 'string' ? item.str : '';
    if (str.length > 0) {
      if (out.length > 0 && !out.endsWith('\n') && !out.endsWith(' ') && !str.startsWith(' ')) {
        out += ' ';
      }
      out += str;
    }
    if (item.hasEOL && !out.endsWith('\n')) {
      out += '\n';
    }
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

/** Finds all literal occurrences of `query` inside `text` on `page`, returning context snippets. */
export function findTextMatchesInPage(
  page: number,
  text: string,
  query: string,
  options: { caseSensitive?: boolean; maxMatches?: number; contextChars?: number } = {},
): SearchMatch[] {
  const needle = query.trim();
  if (!needle || !text) return [];

  const caseSensitive = options.caseSensitive ?? false;
  const maxMatches = options.maxMatches ?? MAX_SEARCH_MATCHES;
  const contextChars = options.contextChars ?? 32;

  const haystack = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  if (target.length === 0) return [];

  const matches: SearchMatch[] = [];
  let from = 0;
  while (matches.length < maxMatches) {
    const idx = haystack.indexOf(target, from);
    if (idx === -1) break;
    const end = idx + target.length;
    const snippetStart = Math.max(0, idx - contextChars);
    const snippetEnd = Math.min(text.length, end + contextChars);
    const before =
      (snippetStart > 0 ? '…' : '') + text.slice(snippetStart, idx).replace(/\s+/g, ' ');
    const match = text.slice(idx, end);
    const after =
      text.slice(end, snippetEnd).replace(/\s+/g, ' ') + (snippetEnd < text.length ? '…' : '');
    matches.push({
      id: `${page}:${idx}`,
      page,
      index: idx,
      before,
      match,
      after,
    });
    from = idx + Math.max(1, target.length);
  }
  return matches;
}

/**
 * Flattens a nested PDF outline tree iteratively (safe against deep nesting)
 * into a linear list with depth and resolved 1-based page numbers.
 */
export function flattenOutlineNodes(
  nodes: readonly RawOutlineNode[] | null | undefined,
  resolvePage: (node: RawOutlineNode) => number | null,
  maxItems = MAX_OUTLINE_ITEMS,
): OutlineEntry[] {
  if (!nodes || nodes.length === 0) return [];
  const result: OutlineEntry[] = [];
  const stack: { node: RawOutlineNode; depth: number }[] = [];

  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (node) stack.push({ node, depth: 0 });
  }

  let seq = 0;
  while (stack.length > 0 && result.length < maxItems) {
    const current = stack.pop();
    if (!current) break;
    const { node, depth } = current;
    const rawTitle =
      typeof node.title === 'string' ? node.title.replace(/[\r\n]+/g, ' ').trim() : '';
    const title = rawTitle || s.outlineUntitled;
    const url = typeof node.url === 'string' && node.url.trim() ? node.url.trim() : null;
    const page = resolvePage(node);

    result.push({
      id: `bm-${(seq += 1)}`,
      title,
      depth,
      page,
      url,
    });

    if (depth + 1 < MAX_OUTLINE_DEPTH && Array.isArray(node.items) && node.items.length > 0) {
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        const child = node.items[i];
        if (child) stack.push({ node: child, depth: depth + 1 });
      }
    }
  }
  return result;
}
