'use client';

import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  GalleryHorizontalEnd,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { code } from '@/lib/strings';
import type { PDFDocumentProxy } from '@/lib/vendor/pdfjs';
import {
  Dropzone,
  ErrorNotice,
  FieldsForm,
  IconButton,
  Notice,
  ProgressBar,
  useFieldValues,
  useToolRuntime,
} from '@/ui';
import { drawPage, PasswordPrompt, releaseCanvas, usePdfFile } from '@/ui/pdf-stage';
import {
  clampSlide,
  computeSlideSize,
  formatElapsed,
  nextSlide,
  normalizePointer,
  prevSlide,
  resolvePresentationKey,
} from './logic';
import { fields } from './options';
import { s } from './strings';

const MAX_SLIDE_PIXELS = 6_000_000;
const THUMB_WIDTH = 124;

function SlideThumbnail({
  pdf,
  slideNumber,
  active,
  onSelect,
}: {
  pdf: PDFDocumentProxy;
  slideNumber: number;
  active: boolean;
  onSelect: (slide: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let live = true;

    async function renderThumb() {
      const drawn = await drawPage(
        pdf,
        slideNumber,
        (shown) => {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const scale = THUMB_WIDTH / Math.max(1, shown.width);
          return {
            width: Math.max(1, Math.round(shown.width * scale * dpr)),
            height: Math.max(1, Math.round(shown.height * scale * dpr)),
          };
        },
        controller.signal,
      );
      try {
        if (!live || controller.signal.aborted) return;
        const target = canvasRef.current;
        if (!target) return;
        target.width = drawn.canvas.width;
        target.height = drawn.canvas.height;
        const cssHeight = Math.max(
          1,
          Math.round((THUMB_WIDTH * drawn.shown.height) / Math.max(1, drawn.shown.width)),
        );
        target.style.width = code`${THUMB_WIDTH}px`;
        target.style.height = code`${cssHeight}px`;
        target.getContext('2d')?.drawImage(drawn.canvas, 0, 0);
      } finally {
        releaseCanvas(drawn.canvas);
      }
    }

    void renderThumb().catch(() => {
      // Ignore canceled thumbnail rendering.
    });

    const canvas = canvasRef.current;
    return () => {
      live = false;
      controller.abort();
      releaseCanvas(canvas);
    };
  }, [pdf, slideNumber]);

  return (
    <button
      type="button"
      onClick={() => onSelect(slideNumber)}
      aria-current={active ? 'page' : undefined}
      className={code`flex shrink-0 flex-col items-center gap-1 rounded-md border p-1.5 transition-colors ${
        active
          ? 'border-accent bg-accent/15 text-ink'
          : 'border-line bg-surface text-ink-soft hover:border-ink-soft/40 hover:text-ink'
      }`}
    >
      <canvas ref={canvasRef} className="block rounded border border-line/60 bg-white" />
      <span className="font-mono text-2xs tabular">{s.slideNumber(slideNumber)}</span>
    </button>
  );
}

export default function PresentationWorkbench({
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
  const { values, set } = useFieldValues(fields);
  const { state, unlock } = usePdfFile(file);
  const opened = state.status === 'ready' ? state : null;
  const pdf = opened?.pdf ?? null;
  const totalSlides = opened?.pageCount ?? 1;

  const [slide, setSlide] = useState(1);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const [laserOn, setLaserOn] = useState(false);
  const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(null);
  const [thumbsOpen, setThumbsOpen] = useState(false);
  const [blackout, setBlackout] = useState(false);
  const [timerRunning, setTimerRunning] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [viewport, setViewport] = useState({ width: 880, height: 520 });
  const [slideError, setSlideError] = useState<unknown>(null);

  const stageHostRef = useRef<HTMLDivElement>(null);
  const stageAreaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const preloadRef = useRef<{
    slide: number;
    width: number;
    height: number;
    cssWidth: number;
    cssHeight: number;
    canvas: HTMLCanvasElement;
  } | null>(null);

  const current = clampSlide(slide, totalSlides);
  const isFullscreen = nativeFullscreen || fallbackFullscreen;

  // Track viewport size of the presentation area.
  useEffect(() => {
    const el = stageAreaRef.current;
    if (!el) return;
    const measure = () => {
      setViewport({
        width: Math.max(240, Math.round(el.clientWidth - 24)),
        height: Math.max(200, Math.round(el.clientHeight - 24)),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pdf, isFullscreen, thumbsOpen]);

  // Sync native fullscreenchange events.
  useEffect(() => {
    const onFsChange = () => {
      const active = document.fullscreenElement === stageHostRef.current;
      setNativeFullscreen(active);
      if (!active) {
        // Keep fallback off when native fullscreen exits normally.
        setFallbackFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Elapsed timer interval.
  useEffect(() => {
    if (!pdf || !timerRunning) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((sec) => sec + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [pdf, timerRunning]);

  // Clean up preloaded slide canvas when PDF changes or unmounts.
  useEffect(() => {
    return () => {
      if (preloadRef.current) {
        releaseCanvas(preloadRef.current.canvas);
        preloadRef.current = null;
      }
    };
  }, [pdf]);

  const toggleFullscreen = useCallback(() => {
    if (isFullscreen) {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {
          // Ignore exit errors.
        });
      }
      setNativeFullscreen(false);
      setFallbackFullscreen(false);
      return;
    }

    const host = stageHostRef.current;
    if (host && typeof host.requestFullscreen === 'function') {
      try {
        const promise = host.requestFullscreen();
        if (promise && typeof promise.then === 'function') {
          void promise.then(
            () => {
              if (document.fullscreenElement !== host) {
                setFallbackFullscreen(true);
              }
            },
            () => {
              setFallbackFullscreen(true);
            },
          );
          return;
        }
      } catch {
        // Fall through to CSS fallback.
      }
    }
    setFallbackFullscreen(true);
  }, [isFullscreen]);

  // Render active slide and preload current + 1 offscreen.
  useEffect(() => {
    if (!pdf) return;
    const controller = new AbortController();
    let live = true;

    const calcPixels = (shown: { width: number; height: number }) => {
      const css = computeSlideSize(shown, viewport, values.fitMode);
      const rawDpr = Math.min(3, window.devicePixelRatio || 1);
      const maxDpr = Math.sqrt(MAX_SLIDE_PIXELS / Math.max(1, css.width * css.height));
      const dpr = Math.max(1, Math.min(rawDpr, maxDpr));
      return {
        cssWidth: css.width,
        cssHeight: css.height,
        width: Math.max(1, Math.round(css.width * dpr)),
        height: Math.max(1, Math.round(css.height * dpr)),
      };
    };

    const paintToVisible = (source: HTMLCanvasElement, cssWidth: number, cssHeight: number) => {
      const visible = canvasRef.current;
      if (!visible) return;
      visible.width = source.width;
      visible.height = source.height;
      visible.style.width = code`${cssWidth}px`;
      visible.style.height = code`${cssHeight}px`;
      visible.getContext('2d')?.drawImage(source, 0, 0);
    };

    async function renderAndPreload() {
      if (!pdf) return;
      // Check if we already have an exact preloaded buffer for this slide & viewport.
      const preloaded = preloadRef.current;
      if (preloaded && preloaded.slide === current) {
        paintToVisible(preloaded.canvas, preloaded.cssWidth, preloaded.cssHeight);
      }

      let dims: { cssWidth: number; cssHeight: number } = { cssWidth: 640, cssHeight: 360 };
      const drawn = await drawPage(
        pdf,
        current,
        (shown) => {
          const sized = calcPixels(shown);
          dims = { cssWidth: sized.cssWidth, cssHeight: sized.cssHeight };
          return { width: sized.width, height: sized.height };
        },
        controller.signal,
      );
      try {
        if (!live || controller.signal.aborted) return;
        setSlideError(null);
        paintToVisible(drawn.canvas, dims.cssWidth, dims.cssHeight);
      } finally {
        releaseCanvas(drawn.canvas);
      }

      // Preload next slide offscreen if there is one.
      if (current < totalSlides && live && !controller.signal.aborted) {
        const nextNum = current + 1;
        let nextCss = { cssWidth: 640, cssHeight: 360 };
        const nextDrawn = await drawPage(
          pdf,
          nextNum,
          (shown) => {
            const sized = calcPixels(shown);
            nextCss = { cssWidth: sized.cssWidth, cssHeight: sized.cssHeight };
            return { width: sized.width, height: sized.height };
          },
          controller.signal,
        );
        if (!live || controller.signal.aborted) {
          releaseCanvas(nextDrawn.canvas);
          return;
        }
        if (preloadRef.current && preloadRef.current.canvas !== nextDrawn.canvas) {
          releaseCanvas(preloadRef.current.canvas);
        }
        preloadRef.current = {
          slide: nextNum,
          width: nextDrawn.canvas.width,
          height: nextDrawn.canvas.height,
          cssWidth: nextCss.cssWidth,
          cssHeight: nextCss.cssHeight,
          canvas: nextDrawn.canvas,
        };
      }
    }

    void renderAndPreload().catch((err) => {
      if (live && !controller.signal.aborted) setSlideError(err);
    });

    return () => {
      live = false;
      controller.abort();
    };
  }, [pdf, current, totalSlides, viewport, values.fitMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    return () => releaseCanvas(canvas);
  }, [pdf]);

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!pdf || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable]')) return;
    if (event.key === ' ' && target?.closest('button, a')) return;

    const cmd = resolvePresentationKey(event);
    if (!cmd) return;
    event.preventDefault();

    switch (cmd) {
      case 'next':
        setSlide((curr) => nextSlide(curr, totalSlides));
        break;
      case 'prev':
        setSlide((curr) => prevSlide(curr, totalSlides));
        break;
      case 'first':
        setSlide(1);
        break;
      case 'last':
        setSlide(totalSlides);
        break;
      case 'fullscreen':
        toggleFullscreen();
        break;
      case 'laser':
        setLaserOn((on) => {
          if (on) setLaserPos(null);
          return !on;
        });
        break;
      case 'thumbnails':
        setThumbsOpen((open) => !open);
        break;
      case 'timer':
        setTimerRunning((run) => !run);
        break;
      case 'blackout':
        setBlackout((on) => !on);
        break;
      case 'escape':
        if (blackout) setBlackout(false);
        else if (fallbackFullscreen) setFallbackFullscreen(false);
        break;
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  function onSlidePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!laserOn) return;
    const pos = normalizePointer(
      event.clientX,
      event.clientY,
      event.currentTarget.getBoundingClientRect(),
    );
    setLaserPos(pos);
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
      {slideError ? <ErrorNotice error={slideError} /> : null}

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
        <div className="flex flex-col gap-3">
          <FieldsForm fields={fields} values={values} onChange={set} layout="row" />

          <section
            ref={stageHostRef}
            aria-label={s.presentationLabel}
            data-presentation=""
            data-presentation-fullscreen={isFullscreen ? 'true' : 'false'}
            data-slide={current}
            className={code`bg-neutral-950 flex flex-col overflow-hidden border border-line text-white ${
              fallbackFullscreen && !nativeFullscreen
                ? 'fixed inset-0 z-50 rounded-none'
                : 'min-h-[540px] rounded-lg shadow-lift'
            }`}
          >
            {/* Top Controls */}
            <div
              role="toolbar"
              aria-label={s.controlsLabel}
              className="bg-neutral-900 flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2 text-white"
            >
              <div className="flex items-center gap-1">
                <IconButton
                  label={s.previousSlide}
                  icon={<ChevronLeft aria-hidden="true" />}
                  disabled={current <= 1}
                  onClick={() => setSlide((c) => prevSlide(c, totalSlides))}
                />
                <span
                  role="status"
                  data-slide-status=""
                  className="min-w-24 text-center font-mono text-xs tabular"
                >
                  {s.slideOf(current, totalSlides)}
                </span>
                <IconButton
                  label={s.nextSlide}
                  icon={<ChevronRight aria-hidden="true" />}
                  disabled={current >= totalSlides}
                  onClick={() => setSlide((c) => nextSlide(c, totalSlides))}
                />
              </div>

              <div className="flex items-center gap-1">
                <IconButton
                  label={s.toggleLaser}
                  icon={<Crosshair aria-hidden="true" />}
                  variant={laserOn ? 'secondary' : 'ghost'}
                  aria-pressed={laserOn}
                  data-laser-toggle=""
                  onClick={() =>
                    setLaserOn((on) => {
                      if (on) setLaserPos(null);
                      return !on;
                    })
                  }
                />
                <IconButton
                  label={s.toggleThumbnails}
                  icon={<GalleryHorizontalEnd aria-hidden="true" />}
                  variant={thumbsOpen ? 'secondary' : 'ghost'}
                  aria-pressed={thumbsOpen}
                  data-thumbnails-toggle=""
                  onClick={() => setThumbsOpen((open) => !open)}
                />
                <IconButton
                  label={s.toggleBlackout}
                  icon={<Moon aria-hidden="true" />}
                  variant={blackout ? 'secondary' : 'ghost'}
                  aria-pressed={blackout}
                  data-blackout-toggle=""
                  onClick={() => setBlackout((on) => !on)}
                />
              </div>

              {values.showTimer ? (
                <div className="flex items-center gap-1 rounded-md border border-white/15 bg-black/30 px-2 py-0.5">
                  <span data-timer="" className="font-mono text-xs tabular">
                    {formatElapsed(elapsedSeconds)}
                  </span>
                  <IconButton
                    label={timerRunning ? s.pauseTimer : s.startTimer}
                    icon={
                      timerRunning ? (
                        <Pause className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="size-3.5" aria-hidden="true" />
                      )
                    }
                    data-timer-toggle=""
                    onClick={() => setTimerRunning((r) => !r)}
                  />
                  <IconButton
                    label={s.resetTimer}
                    icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
                    onClick={() => setElapsedSeconds(0)}
                  />
                </div>
              ) : null}

              <div className="ml-auto flex items-center gap-1">
                <IconButton
                  label={isFullscreen ? s.exitFullscreen : s.enterFullscreen}
                  icon={
                    isFullscreen ? (
                      <Minimize2 aria-hidden="true" />
                    ) : (
                      <Maximize2 aria-hidden="true" />
                    )
                  }
                  aria-pressed={isFullscreen}
                  data-fullscreen-toggle=""
                  onClick={() => toggleFullscreen()}
                />
              </div>
            </div>

            {/* Slide Stage + Laser & Blackout Overlays */}
            <div
              ref={stageAreaRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-3"
            >
              <div
                onPointerMove={onSlidePointerMove}
                onPointerDown={onSlidePointerMove}
                onPointerLeave={() => setLaserPos(null)}
                data-laser-active={laserOn ? 'true' : 'false'}
                className={code`relative rounded bg-white shadow-2xl select-none ${
                  laserOn ? 'cursor-crosshair' : ''
                }`}
              >
                <canvas ref={canvasRef} className="block rounded" />
                {laserOn && laserPos ? (
                  <div
                    data-laser-dot=""
                    aria-hidden="true"
                    style={{
                      left: code`${laserPos.x * 100}%`,
                      top: code`${laserPos.y * 100}%`,
                      backgroundColor: values.laserColor,
                      boxShadow: code`0 0 12px 4px ${values.laserColor}`,
                    }}
                    className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white/80"
                  />
                ) : null}
              </div>

              {blackout ? (
                <div
                  data-blackout-overlay=""
                  onClick={() => setBlackout(false)}
                  className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center bg-black p-6 text-center"
                >
                  <p className="text-sm text-white/70">{s.blackoutHint}</p>
                </div>
              ) : null}
            </div>

            {/* Collapsible Thumbnail Strip */}
            {thumbsOpen ? (
              <div
                aria-label={s.thumbnailsLabel}
                data-thumbnails-strip=""
                className="bg-neutral-900/95 flex gap-2 overflow-x-auto border-t border-white/10 p-2.5"
              >
                {Array.from({ length: totalSlides }, (_, idx) => idx + 1).map((num) => (
                  <SlideThumbnail
                    key={num}
                    pdf={pdf}
                    slideNumber={num}
                    active={num === current}
                    onSelect={setSlide}
                  />
                ))}
              </div>
            ) : null}

            <p className="bg-neutral-900 border-t border-white/10 px-3 py-1.5 text-2xs text-white/70">
              {s.shortcutsHelp}
            </p>
          </section>
        </div>
      ) : null}
    </>
  );
}
