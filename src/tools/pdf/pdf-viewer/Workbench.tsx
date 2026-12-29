'use client';

import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  RotateCw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { abortError } from '@/lib/errors';
import { code } from '@/lib/strings';
import type { PDFDocumentProxy } from '@/lib/vendor/pdfjs';
import {
  Button,
  DownloadButton,
  Dropzone,
  ErrorNotice,
  IconButton,
  Notice,
  ProgressBar,
  TextInput,
  useDebouncedValue,
  useToolRuntime,
} from '@/ui';
import { PageNav, PasswordPrompt, releaseCanvas, usePdfFile } from '@/ui/pdf-stage';
import {
  clampPage,
  findTextMatchesInPage,
  flattenOutlineNodes,
  joinPageText,
  rotateClockwise,
  rotateCounterClockwise,
  stageWidth,
  stepZoom,
  ZOOM_STEPS,
  zoomPercent,
  type OutlineEntry,
  type RawOutlineNode,
  type Rotation,
  type SearchMatch,
  type Zoom,
} from './logic';
import { s } from './strings';

const MAX_STAGE_PIXELS = 6_000_000;
const THUMB_WIDTH = 128;

async function resolveOutline(pdf: PDFDocumentProxy): Promise<OutlineEntry[]> {
  const rawOutline = (await pdf.getOutline()) as RawOutlineNode[] | null;
  if (!rawOutline || rawOutline.length === 0) return [];

  const resolvedPages = new WeakMap<RawOutlineNode, number | null>();
  const stack: RawOutlineNode[] = [...rawOutline];
  const refCache = new Map<string, number | null>();

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    let page: number | null = null;
    try {
      let dest: unknown = node.dest;
      if (typeof dest === 'string') {
        dest = await pdf.getDestination(dest);
      }
      if (Array.isArray(dest) && dest.length > 0) {
        const target = dest[0] as { num?: number; gen?: number } | number | null;
        if (typeof target === 'number' && Number.isInteger(target)) {
          page = clampPage(target + 1, pdf.numPages);
        } else if (target && typeof target === 'object' && typeof target.num === 'number') {
          const key = code`${target.num}:${target.gen ?? 0}`;
          if (refCache.has(key)) {
            page = refCache.get(key) ?? null;
          } else {
            const idx = await pdf.getPageIndex(
              target as Parameters<PDFDocumentProxy['getPageIndex']>[0],
            );
            page = clampPage(idx + 1, pdf.numPages);
            refCache.set(key, page);
          }
        }
      }
    } catch {
      page = null;
    }
    resolvedPages.set(node, page);
    if (Array.isArray(node.items)) {
      for (const child of node.items) {
        if (child) stack.push(child);
      }
    }
  }

  return flattenOutlineNodes(rawOutline, (node) => resolvedPages.get(node) ?? null);
}

function ThumbnailTile({
  pdf,
  pageNumber,
  active,
  onSelect,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  onSelect: (page: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    let cancelled = false;

    async function renderThumb() {
      const page = await pdf.getPage(pageNumber);
      try {
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = THUMB_WIDTH / Math.max(1, base.width);
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const pixelViewport = page.getViewport({ scale: scale * dpr });
        const target = canvasRef.current;
        if (!target || cancelled) return;

        target.width = Math.max(1, Math.round(pixelViewport.width));
        target.height = Math.max(1, Math.round(pixelViewport.height));
        target.style.width = code`${Math.round(viewport.width)}px`;
        target.style.height = code`${Math.round(viewport.height)}px`;
        const ctx = target.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, target.width, target.height);

        const task = page.render({ canvas: target, canvasContext: ctx, viewport: pixelViewport });
        const stop = () => task.cancel();
        controller.signal.addEventListener('abort', stop, { once: true });
        try {
          await task.promise;
        } catch (err) {
          if (!controller.signal.aborted) throw err;
        } finally {
          controller.signal.removeEventListener('abort', stop);
        }
      } finally {
        page.cleanup();
      }
    }

    void renderThumb().catch(() => {
      // Ignore canceled/transient thumbnail errors.
    });

    return () => {
      cancelled = true;
      controller.abort();
      releaseCanvas(canvas);
    };
  }, [pdf, pageNumber]);

  return (
    <button
      type="button"
      onClick={() => onSelect(pageNumber)}
      aria-current={active ? 'page' : undefined}
      className={code`flex flex-col items-center gap-1.5 rounded-md border p-2 text-center transition-colors ${
        active
          ? 'border-accent bg-accent/10 text-ink'
          : 'border-line bg-surface text-ink-soft hover:border-ink-soft/40 hover:text-ink'
      }`}
    >
      <canvas ref={canvasRef} className="block rounded border border-line/70 bg-white shadow-sm" />
      <span className="font-mono text-2xs tabular">{s.pageNumber(pageNumber)}</span>
    </button>
  );
}

export default function ViewerWorkbench({
  file,
  refusal,
  warning,
  onChooseFiles,
}: {
  file: File;
  refusal: unknown;
  warning: string | null;
  onChooseFiles: (files: File[]) => void;
}) {
  const runtime = useToolRuntime();
  const { state, unlock } = usePdfFile(file);
  const opened = state.status === 'ready' ? state : null;
  const pdf = opened?.pdf ?? null;
  const pageCount = opened?.pageCount ?? 1;

  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [rotation, setRotation] = useState<Rotation>(0);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'thumbnails' | 'bookmarks'>('thumbnails');
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [pageSizes, setPageSizes] = useState<{
    page: number;
    width: number;
    height: number;
  } | null>(null);
  const [room, setRoom] = useState(0);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState<unknown>(null);

  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 200);
  const [searchResult, setSearchResult] = useState<{
    query: string;
    matches: SearchMatch[];
  } | null>(null);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  const stageAreaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textCacheRef = useRef<Map<number, string>>(new Map());

  const current = clampPage(page, pageCount);

  // Measure available container width for Fit zoom.
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const measure = () => setRoom(Math.max(240, Math.round(el.clientWidth - 24)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pdf, sidebarOpen]);

  // Load document outline / bookmarks when PDF opens.
  useEffect(() => {
    if (!pdf) {
      textCacheRef.current.clear();
      return;
    }
    let live = true;
    textCacheRef.current.clear();
    void resolveOutline(pdf).then((entries) => {
      if (live) setOutline(entries);
    });
    return () => {
      live = false;
    };
  }, [pdf]);

  const shownOutline = pdf ? outline : [];
  const unscaledWidth = pageSizes?.page === current ? pageSizes.width : 595;
  const targetWidth = stageWidth(zoom, unscaledWidth, room);
  const percent = zoomPercent(targetWidth, unscaledWidth);

  // Render active page at zoom & display rotation.
  useEffect(() => {
    if (!pdf) return;
    const controller = new AbortController();
    let live = true;

    async function renderCurrentPage() {
      if (!pdf) return;
      if (live) setRendering(true);
      const pdfPage = await pdf.getPage(current);
      let offscreen: HTMLCanvasElement | null = null;
      try {
        if (controller.signal.aborted || !live) return;
        const totalRotation = (pdfPage.rotate + rotation) % 360;
        const baseViewport = pdfPage.getViewport({ scale: 1, rotation: totalRotation });
        if (live) {
          setPageSizes({
            page: current,
            width: baseViewport.width,
            height: baseViewport.height,
          });
        }

        const cssWidth = stageWidth(zoom, baseViewport.width, room);
        const cssScale = cssWidth / Math.max(1, baseViewport.width);
        const cssHeight = Math.max(1, Math.round(baseViewport.height * cssScale));

        const rawDpr = Math.min(3, window.devicePixelRatio || 1);
        const maxDprByPixels = Math.sqrt(MAX_STAGE_PIXELS / Math.max(1, cssWidth * cssHeight));
        const pixelRatio = Math.max(1, Math.min(rawDpr, maxDprByPixels));

        const pixelViewport = pdfPage.getViewport({
          scale: cssScale * pixelRatio,
          rotation: totalRotation,
        });

        offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.round(pixelViewport.width));
        offscreen.height = Math.max(1, Math.round(pixelViewport.height));
        const ctx = offscreen.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, offscreen.width, offscreen.height);

        const task = pdfPage.render({
          canvas: offscreen,
          canvasContext: ctx,
          viewport: pixelViewport,
        });
        const stop = () => task.cancel();
        controller.signal.addEventListener('abort', stop, { once: true });
        try {
          await task.promise;
        } catch (err) {
          if (controller.signal.aborted) throw abortError();
          throw err;
        } finally {
          controller.signal.removeEventListener('abort', stop);
        }

        if (!live || controller.signal.aborted) return;
        setRenderError(null);
        const visible = canvasRef.current;
        if (visible) {
          visible.width = offscreen.width;
          visible.height = offscreen.height;
          visible.style.width = code`${cssWidth}px`;
          visible.style.height = code`${cssHeight}px`;
          const vCtx = visible.getContext('2d');
          vCtx?.drawImage(offscreen, 0, 0);
        }
      } finally {
        pdfPage.cleanup();
        releaseCanvas(offscreen);
      }
    }

    void renderCurrentPage()
      .catch((err) => {
        if (!controller.signal.aborted && live) setRenderError(err);
      })
      .finally(() => {
        if (live) setRendering(false);
      });

    return () => {
      live = false;
      controller.abort();
    };
  }, [pdf, current, zoom, rotation, room]);

  // Release main canvas when component unmounts or PDF changes.
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => releaseCanvas(canvas);
  }, [pdf]);

  // Cross-page text search using page.getTextContent().
  const needle = debouncedQuery.trim();
  const searching = Boolean(pdf && needle && searchResult?.query !== needle);
  const matches = pdf && needle && searchResult?.query === needle ? searchResult.matches : [];

  useEffect(() => {
    if (!pdf || !needle) return;

    let live = true;

    async function runSearch() {
      if (!pdf) return;
      const allMatches: SearchMatch[] = [];
      for (let p = 1; p <= pdf.numPages; p += 1) {
        if (!live) return;
        let text = textCacheRef.current.get(p);
        if (text === undefined) {
          const pdfPage = await pdf.getPage(p);
          try {
            const content = await pdfPage.getTextContent();
            text = joinPageText(content.items as readonly { str?: string; hasEOL?: boolean }[]);
            textCacheRef.current.set(p, text);
          } finally {
            pdfPage.cleanup();
          }
        }
        const pageHits = findTextMatchesInPage(p, text, needle);
        for (const hit of pageHits) {
          allMatches.push(hit);
          if (allMatches.length >= 500) break;
        }
        if (allMatches.length >= 500) break;
      }

      if (!live) return;
      setSearchResult({ query: needle, matches: allMatches });
      if (allMatches.length > 0) {
        setActiveMatchIndex(0);
        setPage(allMatches[0]!.page);
      } else {
        setActiveMatchIndex(0);
      }
    }

    void runSearch().catch(() => {
      if (live) setSearchResult({ query: needle, matches: [] });
    });

    return () => {
      live = false;
    };
  }, [pdf, needle]);

  function stepMatch(delta: -1 | 1) {
    if (matches.length === 0) return;
    const next = (activeMatchIndex + delta + matches.length) % matches.length;
    setActiveMatchIndex(next);
    const target = matches[next];
    if (target) setPage(target.page);
  }

  return (
    <>
      <Dropzone
        accept={runtime?.files?.accept}
        multiple={false}
        compact
        onFiles={onChooseFiles}
        title={s.dropTitle}
        hint={s.dropHint}
      />
      {refusal ? <ErrorNotice error={refusal} /> : null}
      {warning ? <Notice tone="warn">{warning}</Notice> : null}
      {renderError ? <ErrorNotice error={renderError} /> : null}

      {state.status === 'opening' ? <ProgressBar value={null} label={s.opening} /> : null}
      {state.status === 'failed' ? <ErrorNotice error={state.error} /> : null}
      {state.status === 'locked' ? (
        <PasswordPrompt
          name={file.name}
          note={s.protectedNote}
          wrongPassword={state.wrongPassword}
          trying={state.trying}
          onSubmit={unlock}
        />
      ) : null}

      {opened && pdf ? (
        <section
          aria-label={s.documentTitle}
          data-viewer=""
          className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-lift"
        >
          {/* Top Viewer Toolbar */}
          <div
            role="toolbar"
            aria-label={s.toolbarLabel}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-sunken/60 px-3 py-2"
          >
            <div className="flex items-center gap-1">
              <IconButton
                label={s.toggleSidebar}
                icon={
                  sidebarOpen ? (
                    <PanelLeftClose aria-hidden="true" />
                  ) : (
                    <PanelLeftOpen aria-hidden="true" />
                  )
                }
                aria-expanded={sidebarOpen}
                variant={sidebarOpen ? 'secondary' : 'ghost'}
                onClick={() => setSidebarOpen((open) => !open)}
              />
            </div>

            <div role="group" aria-label={s.zoomLabel} className="flex items-center gap-1">
              <IconButton
                label={s.zoomOut}
                icon={<ZoomOut aria-hidden="true" />}
                disabled={percent <= ZOOM_STEPS[0]}
                onClick={() => setZoom(stepZoom(percent, -1))}
              />
              <span
                role="status"
                data-zoom=""
                className="min-w-12 text-center font-mono text-2xs text-ink-soft tabular"
              >
                {s.zoomValue(percent)}
              </span>
              <IconButton
                label={s.zoomIn}
                icon={<ZoomIn aria-hidden="true" />}
                disabled={percent >= ZOOM_STEPS[ZOOM_STEPS.length - 1]!}
                onClick={() => setZoom(stepZoom(percent, 1))}
              />
              <Button
                size="sm"
                variant={zoom === 'fit' ? 'secondary' : 'ghost'}
                onClick={() => setZoom('fit')}
              >
                {s.zoomFit}
              </Button>
              <Button
                size="sm"
                variant={zoom === 100 ? 'secondary' : 'ghost'}
                onClick={() => setZoom(100)}
              >
                {s.zoomActual}
              </Button>
            </div>

            <div className="flex items-center gap-1">
              <IconButton
                label={s.rotateLeft}
                icon={<RotateCcw aria-hidden="true" />}
                onClick={() => setRotation((r) => rotateCounterClockwise(r))}
              />
              <span
                data-rotation={rotation}
                className="min-w-9 text-center font-mono text-2xs text-ink-soft tabular"
              >
                {s.rotationValue(rotation)}
              </span>
              <IconButton
                label={s.rotateRight}
                icon={<RotateCw aria-hidden="true" />}
                onClick={() => setRotation((r) => rotateClockwise(r))}
              />
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <PageNav page={current} pageCount={pageCount} onPage={(p) => setPage(p)} />
              <DownloadButton
                filename={file.name}
                content={file}
                label={s.downloadOriginal}
                size="sm"
                variant="secondary"
              />
            </div>
          </div>

          {/* Search Bar */}
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
            <div className="relative min-w-52 flex-1">
              <TextInput
                label={s.searchLabel}
                value={query}
                onChange={setQuery}
                placeholder={s.searchPlaceholder}
                autoComplete="off"
              />
            </div>
            {query.trim() ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  role="status"
                  data-search-status=""
                  className="font-mono text-xs text-ink-soft tabular"
                >
                  {searching
                    ? s.searching
                    : matches.length === 0
                      ? s.noMatches
                      : s.matchOf(activeMatchIndex + 1, matches.length)}
                </span>
                <IconButton
                  label={s.previousMatch}
                  icon={<ChevronUp aria-hidden="true" />}
                  disabled={matches.length === 0}
                  onClick={() => stepMatch(-1)}
                />
                <IconButton
                  label={s.nextMatch}
                  icon={<ChevronDown aria-hidden="true" />}
                  disabled={matches.length === 0}
                  onClick={() => stepMatch(1)}
                />
                <IconButton
                  label={s.clearSearch}
                  icon={<X aria-hidden="true" />}
                  onClick={() => setQuery('')}
                />
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs text-ink-soft">
                <Search className="size-3.5" aria-hidden="true" />
              </span>
            )}
          </div>

          {/* Search Match Snippets Strip */}
          {query.trim() && matches.length > 0 ? (
            <div
              aria-label={s.matchesFound(matches.length)}
              className="flex max-h-36 flex-col gap-1 overflow-y-auto border-b border-line bg-sunken/35 px-3 py-2"
            >
              {matches.slice(0, 50).map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveMatchIndex(idx);
                    setPage(item.page);
                  }}
                  className={code`flex items-baseline gap-2 rounded px-2 py-1 text-left text-xs transition-colors ${
                    idx === activeMatchIndex
                      ? 'bg-accent/15 text-ink'
                      : 'text-ink-soft hover:bg-sunken hover:text-ink'
                  }`}
                >
                  <span className="shrink-0 font-mono text-2xs font-medium text-accent tabular">
                    {s.matchPage(item.page)}
                  </span>
                  <span className="truncate">
                    {item.before}
                    <mark className="bg-amber-200 text-neutral-950 rounded px-0.5">
                      {item.match}
                    </mark>
                    {item.after}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {/* Main Split: Collapsible Sidebar + Read-only Page Stage */}
          <div className="flex min-h-[520px] flex-col md:flex-row">
            {sidebarOpen ? (
              <aside
                aria-label={s.sidebarLabel}
                data-viewer-sidebar=""
                className="flex w-full shrink-0 flex-col border-b border-line bg-sunken/40 md:w-64 md:border-r md:border-b-0"
              >
                <div className="grid grid-cols-2 border-b border-line">
                  <button
                    type="button"
                    aria-pressed={sidebarTab === 'thumbnails'}
                    onClick={() => setSidebarTab('thumbnails')}
                    className={code`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors ${
                      sidebarTab === 'thumbnails'
                        ? 'border-b-2 border-accent bg-surface text-ink'
                        : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    <LayoutGrid className="size-3.5" aria-hidden="true" />
                    {s.thumbnailsTab}
                  </button>
                  <button
                    type="button"
                    aria-pressed={sidebarTab === 'bookmarks'}
                    onClick={() => setSidebarTab('bookmarks')}
                    className={code`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors ${
                      sidebarTab === 'bookmarks'
                        ? 'border-b-2 border-accent bg-surface text-ink'
                        : 'text-ink-soft hover:text-ink'
                    }`}
                  >
                    <Bookmark className="size-3.5" aria-hidden="true" />
                    {s.bookmarksTab}
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto p-2.5 md:max-h-[680px]">
                  {sidebarTab === 'thumbnails' ? (
                    <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
                      {Array.from({ length: pageCount }, (_, i) => i + 1).map((p) => (
                        <ThumbnailTile
                          key={p}
                          pdf={pdf}
                          pageNumber={p}
                          active={p === current}
                          onSelect={setPage}
                        />
                      ))}
                    </div>
                  ) : shownOutline.length === 0 ? (
                    <p className="p-2 text-xs text-ink-soft">{s.noBookmarks}</p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {shownOutline.map((entry) => (
                        <li key={entry.id}>
                          <button
                            type="button"
                            disabled={entry.page === null}
                            onClick={() => {
                              if (entry.page !== null) setPage(entry.page);
                            }}
                            style={{ paddingInlineStart: code`${8 + entry.depth * 14}px` }}
                            className={code`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                              entry.page === current
                                ? 'bg-accent/15 font-medium text-ink'
                                : entry.page !== null
                                  ? 'text-ink-soft hover:bg-sunken hover:text-ink'
                                  : 'cursor-default text-ink-soft/60'
                            }`}
                          >
                            <span className="truncate">{entry.title}</span>
                            {entry.page !== null ? (
                              <span className="shrink-0 font-mono text-2xs tabular">
                                {entry.page}
                              </span>
                            ) : entry.url ? (
                              <span className="shrink-0 text-2xs">{s.outlineExternal}</span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </aside>
            ) : null}

            {/* Page Stage */}
            <div
              ref={stageAreaRef}
              className="flex min-w-0 flex-1 flex-col items-center overflow-auto bg-sunken/70 p-3"
            >
              {rendering && !pageSizes ? (
                <ProgressBar value={null} label={s.renderingPage} />
              ) : null}
              <div
                data-viewer-stage=""
                data-viewer-page={current}
                className="relative rounded border border-line bg-white shadow-lift"
              >
                <canvas ref={canvasRef} className="block rounded" />
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
