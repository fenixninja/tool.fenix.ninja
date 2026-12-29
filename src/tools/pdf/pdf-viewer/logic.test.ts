import { describe, expect, it } from 'vitest';
import {
  clampPage,
  findTextMatchesInPage,
  flattenOutlineNodes,
  joinPageText,
  rotateClockwise,
  rotateCounterClockwise,
  stageWidth,
  stepZoom,
  zoomPercent,
  type RawOutlineNode,
} from './logic';
import { s } from './strings';

describe('pdf-viewer navigation, zoom, and rotation', () => {
  it('clamps page numbers safely', () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(-4, 5)).toBe(1);
    expect(clampPage(3.9, 5)).toBe(3);
    expect(clampPage(99, 5)).toBe(5);
    expect(clampPage(Number.NaN, 5)).toBe(1);
  });

  it('cycles display rotation clockwise and counter-clockwise', () => {
    expect(rotateClockwise(0)).toBe(90);
    expect(rotateClockwise(90)).toBe(180);
    expect(rotateClockwise(180)).toBe(270);
    expect(rotateClockwise(270)).toBe(0);

    expect(rotateCounterClockwise(0)).toBe(270);
    expect(rotateCounterClockwise(270)).toBe(180);
    expect(rotateCounterClockwise(180)).toBe(90);
    expect(rotateCounterClockwise(90)).toBe(0);
  });

  it('computes stage width and steps zoom presets', () => {
    expect(stageWidth('fit', 600, 800)).toBe(800);
    expect(stageWidth(100, 600, 800)).toBe(600);
    expect(stageWidth(150, 600, 800)).toBe(900);
    expect(zoomPercent(900, 600)).toBe(150);

    expect(stepZoom(100, 1)).toBe(125);
    expect(stepZoom(100, -1)).toBe(75);
    expect(stepZoom(200, 1)).toBe(200);
    expect(stepZoom(50, -1)).toBe(50);
  });
});

describe('pdf-viewer text search', () => {
  it('joins pdf.js text items cleanly', () => {
    const joined = joinPageText([
      { str: 'Hello', hasEOL: false },
      { str: 'world', hasEOL: true },
      { str: 'Next line', hasEOL: false },
    ]);
    expect(joined).toBe('Hello world\nNext line');
  });

  it('finds literal case-insensitive matches with context snippets', () => {
    const text = 'Alpha beta (test+1) gamma (TEST+1) omega';
    const matches = findTextMatchesInPage(2, text, '(test+1)');
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ page: 2, match: '(test+1)' });
    expect(matches[1]).toMatchObject({ page: 2, match: '(TEST+1)' });
  });

  it('handles empty queries, Unicode text, and match caps', () => {
    expect(findTextMatchesInPage(1, 'hello', '   ')).toEqual([]);
    const unicode = 'Café résumé 東京 Café';
    const hits = findTextMatchesInPage(1, unicode, 'café');
    expect(hits).toHaveLength(2);

    const capped = findTextMatchesInPage(1, 'a'.repeat(1000), 'a', { maxMatches: 10 });
    expect(capped).toHaveLength(10);
  });
});

describe('pdf-viewer outline flattening', () => {
  it('flattens nested bookmarks iteratively with depth and fallback titles', () => {
    const tree: RawOutlineNode[] = [
      {
        title: 'Chapter 1\nIntro',
        dest: 'p1',
        items: [{ title: '  ', dest: 'p2', items: [] }],
      },
      { title: 'Chapter 2', url: 'https://example.com' },
    ];

    const entries = flattenOutlineNodes(tree, (node) =>
      node.dest === 'p1' ? 1 : node.dest === 'p2' ? 2 : null,
    );
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ title: 'Chapter 1 Intro', depth: 0, page: 1 });
    expect(entries[1]).toMatchObject({ title: s.outlineUntitled, depth: 1, page: 2 });
    expect(entries[2]).toMatchObject({
      title: 'Chapter 2',
      depth: 0,
      page: null,
      url: 'https://example.com',
    });
  });

  it('respects maxItems on huge outlines without overflowing stack', () => {
    let deep: RawOutlineNode = { title: 'Leaf', items: [] };
    for (let i = 0; i < 100; i += 1) {
      deep = { title: `Level ${i}`, items: [deep] };
    }
    const entries = flattenOutlineNodes([deep], () => 1, 5);
    expect(entries).toHaveLength(5);
  });
});
