'use client';

import {
  ArrowLeftRight,
  Columns2,
  FlipHorizontal2,
  FlipVertical2,
  Redo2,
  RotateCcw,
  RotateCw,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  decodeBitmap,
  ENCODE_INFO,
  encodeCanvas,
  maxCanvasPixels,
  releaseCanvas,
  renderToCanvas,
  sniffBlob,
  type EncodeType,
  type ImageFormat,
} from '@/engines/image-canvas';
import {
  anchorOf,
  canvasMeasure,
  drawTextLines,
  layoutText,
  placeBlock,
  type FontFamily,
  type Position,
  type TextAlign,
} from '@/engines/image-text-layer';
import type { Pixels } from '@/engines/image-tone';
import { cx } from '@/lib/cx';
import { isAbortError, ToolError } from '@/lib/errors';
import { context2d, createCanvas } from '@/lib/files';
import { formatNumber } from '@/lib/format';
import { code } from '@/lib/strings';
import { createWorkerClient, transfer } from '@/lib/worker';
import {
  Button,
  buttonClass,
  Card,
  ColorInput,
  Dropzone,
  ErrorNotice,
  IconButton,
  LazyResultBar,
  Notice,
  NumberInput,
  Pane,
  preloadResultBar,
  ProgressBar,
  Segmented,
  Select,
  Slider,
  Spinner,
  TextInput,
  Toggle,
  useDebouncedValue,
  useFieldValues,
  useInputLimits,
  useToolFileTarget,
  useToolRuntime,
} from '@/ui';
import { useEncodeTypes, useWritableFormat, WritableFormatNotice } from '@/ui/image-formats';
import {
  ASPECT_PRESETS,
  aspectRatioOf,
  applyPhotoPipeline,
  canRedo,
  canUndo,
  checkPipelineSize,
  clampCropRect,
  createHistory,
  createInitialEditState,
  DEFAULT_ADJUST,
  DEFAULT_ANNOTATE,
  DEFAULT_FILTERS,
  editedFilename,
  fitCropAspect,
  hasPixelPipelineChanges,
  MAIN_THREAD_PIXELS,
  mirrorTransform,
  orientedBounds,
  planPhotoExport,
  pushHistory,
  redoHistory,
  rotateTransform,
  setCropField,
  swapAspectChoice,
  undoHistory,
  type AdjustState,
  type AnnotateState,
  type EditHistory,
  type EditState,
  type FilterPreset,
  type FiltersState,
} from './logic';
import { fields as allFields } from './options';
import type { PhotoRenderWorkerApi } from './render.worker';
import { s } from './strings';

const TYPE_OF = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;
const PREFERRED: readonly string[] = ['png', 'jpeg', 'webp'];
const NO_TYPES: readonly EncodeType[] = [];
const PREVIEW_MAX_SIDE = 960;

const worker = createWorkerClient<PhotoRenderWorkerApi>(
  () => new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' }),
);

type Picture = {
  id: number;
  bitmap: ImageBitmap;
  name: string;
  format: ImageFormat | null;
  animated: boolean;
  warning: string | null;
};

export type WorkbenchProps = {
  initialFile: File | null;
  initialSampleTurn: number;
  onClose: () => void;
};

async function createSampleBitmap(): Promise<ImageBitmap> {
  const width = 1200;
  const height = 800;
  const canvas = createCanvas(width, height);
  try {
    const ctx = context2d(canvas);
    const sky = ctx.createLinearGradient(0, 0, width, height);
    sky.addColorStop(0, '#1e3a5f');
    sky.addColorStop(0.55, '#3b82a6');
    sky.addColorStop(1, '#f4a261');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = 'rgba(255, 224, 130, 0.9)';
    ctx.beginPath();
    ctx.arc(880, 220, 96, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#264653';
    ctx.beginPath();
    ctx.moveTo(0, 620);
    ctx.lineTo(360, 380);
    ctx.lineTo(740, 560);
    ctx.lineTo(1020, 410);
    ctx.lineTo(1200, 580);
    ctx.lineTo(1200, 800);
    ctx.lineTo(0, 800);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#2a9d8f';
    ctx.fillRect(0, 640, width, 160);
    return await createImageBitmap(canvas);
  } finally {
    releaseCanvas(canvas);
  }
}

function drawAnnotationOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  annotate: AnnotateState,
) {
  const text = annotate.text.trim();
  if (!text) return;
  const margin = Math.max(12, Math.round(Math.min(width, height) * 0.04));
  const maxWidth = Math.max(40, width - margin * 2);
  const style = {
    family: annotate.font as FontFamily,
    bold: annotate.bold,
    italic: annotate.italic,
    color: annotate.color,
    shadow: annotate.backdrop
      ? undefined
      : { color: 'rgba(0,0,0,0.45)', blur: 6, offsetX: 0, offsetY: 2 },
  };
  const measure = canvasMeasure(style);
  const scaledSize = Math.max(10, Math.round((annotate.fontSize * width) / 1000));
  const lineHeight = 1.25;
  const block = layoutText(text, maxWidth, scaledSize, lineHeight, measure);
  const pos = placeBlock(
    { width, height },
    { width: block.width, height: block.height },
    anchorOf(annotate.position as Position),
    margin,
  );

  if (annotate.backdrop) {
    const padX = Math.max(10, Math.round(scaledSize * 0.45));
    const padY = Math.max(6, Math.round(scaledSize * 0.28));
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = annotate.backdropColor;
    ctx.fillRect(
      Math.max(0, pos.x - padX),
      Math.max(0, pos.y - padY),
      Math.min(width, block.width + padX * 2),
      Math.min(height, block.height + padY * 2),
    );
    ctx.restore();
  }

  drawTextLines(
    ctx,
    block.lines,
    { x: pos.x, y: pos.y, width: block.width },
    block.fontSize,
    lineHeight,
    annotate.align as TextAlign,
    style,
  );
}

export default function PhotoEditorWorkbench({
  initialFile,
  initialSampleTurn,
  onClose,
}: WorkbenchProps) {
  const format = useWritableFormat(allFields, 'format', TYPE_OF, PREFERRED);
  if (!format.fields) return <ProgressBar value={null} label={s.loadingWorkbench} />;
  return (
    <div className="flex flex-col gap-4">
      <WritableFormatNotice format={format} />
      <EditorInner
        fields={format.fields}
        initialFile={initialFile}
        initialSampleTurn={initialSampleTurn}
        onClose={onClose}
      />
    </div>
  );
}

function EditorInner({
  fields,
  initialFile,
  initialSampleTurn,
  onClose,
}: {
  fields: typeof allFields;
  initialFile: File | null;
  initialSampleTurn: number;
  onClose: () => void;
}) {
  const { values, set } = useFieldValues(fields);
  const { checkFile, warnFile } = useInputLimits();
  const runtime = useToolRuntime();
  const writable = useEncodeTypes() ?? NO_TYPES;

  const [picture, setPicture] = useState<Picture | null>(null);
  const [history, setHistory] = useState<EditHistory>(() =>
    createHistory(createInitialEditState({ width: 1, height: 1 })),
  );
  const [draft, setDraft] = useState<EditState | null>(null);
  const [comparing, setComparing] = useState(false);
  const [splitPos, setSplitPos] = useState(50);
  const [loading, setLoading] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const loadAbort = useRef<AbortController | null>(null);
  const openedRef = useRef(0);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTicketRef = useRef(0);

  const activeState = draft ?? history.present;

  useEffect(() => () => picture?.bitmap.close(), [picture]);
  useEffect(
    () => () => {
      loadAbort.current?.abort();
      loadAbort.current = null;
    },
    [],
  );

  async function loadPicture(make: (signal: AbortSignal) => Promise<Omit<Picture, 'id'>>) {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    setLoading(true);
    setError(null);
    preloadResultBar();
    try {
      const next = await make(controller.signal);
      if (controller.signal.aborted) {
        next.bitmap.close();
        return;
      }
      openedRef.current += 1;
      setPicture({ ...next, id: openedRef.current });
      setHistory(createHistory(createInitialEditState(next.bitmap)));
      setDraft(null);
      setComparing(false);
    } catch (caught) {
      if (!controller.signal.aborted && !isAbortError(caught)) setError(caught);
    } finally {
      if (loadAbort.current === controller) {
        loadAbort.current = null;
        setLoading(false);
      }
    }
  }

  function openFile(file: File | undefined) {
    if (!file) return;
    const refused = checkFile(file);
    if (refused) {
      setError(refused);
      return;
    }
    void loadPicture(async (signal) => {
      const [bitmap, sniffed] = await Promise.all([
        decodeBitmap(file, { signal }),
        sniffBlob(file).catch(() => null),
      ]);
      return {
        bitmap,
        name: file.name,
        format: sniffed?.format ?? null,
        animated: sniffed?.animated ?? false,
        warning: warnFile(file),
      };
    });
  }

  function openSample() {
    void loadPicture(async () => {
      const bitmap = await createSampleBitmap();
      return {
        bitmap,
        name: s.sampleName,
        format: 'png',
        animated: false,
        warning: null,
      };
    });
  }

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (initialFile) openFile(initialFile);
      else if (initialSampleTurn > 0) openSample();
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile, initialSampleTurn]);

  useToolFileTarget({
    accept: runtime?.files?.accept,
    multiple: false,
    disabled: false,
    receive: ([file]) => openFile(file),
  });

  function commitState(next: EditState) {
    setDraft(null);
    setHistory((prev) => pushHistory(prev, next));
  }

  function previewLive(next: EditState) {
    setDraft(next);
  }

  function commitLive() {
    if (!draft) return;
    const final = draft;
    setDraft(null);
    setHistory((prev) => pushHistory(prev, final));
  }

  function handleUndo() {
    setDraft(null);
    setHistory((prev) => undoHistory(prev));
  }

  function handleRedo() {
    setDraft(null);
    setHistory((prev) => redoHistory(prev));
  }

  function handleResetAll() {
    if (!picture) return;
    commitState(createInitialEditState(picture.bitmap));
  }

  // Compute preview dimensions & export plan
  const bounds = useMemo(
    () =>
      picture
        ? orientedBounds(picture.bitmap, activeState.transform.quarters)
        : { width: 1, height: 1 },
    [picture, activeState.transform.quarters],
  );

  const exportPlan = useMemo(
    () =>
      picture ? planPhotoExport(picture.bitmap, activeState.transform, maxCanvasPixels()) : null,
    [picture, activeState.transform],
  );

  const outType: EncodeType = useMemo(() => {
    const chosen = `image/${values.format}` as EncodeType;
    if (writable.includes(chosen)) return chosen;
    return writable.includes('image/png') ? 'image/png' : (writable[0] ?? 'image/png');
  }, [values.format, writable]);

  // Render preview canvas whenever picture or activeState changes
  const previewFingerprint = picture
    ? JSON.stringify({ id: picture.id, state: activeState, tab: values.tab, comparing })
    : '';
  const settledExportKey = useDebouncedValue(
    picture ? `${previewFingerprint}|${outType}|${values.quality}` : '',
    220,
  );

  useEffect(() => {
    if (!picture || !exportPlan) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ticket = ++renderTicketRef.current;

    const showFullFrameForCrop = values.tab === 'crop';
    const targetBounds = showFullFrameForCrop
      ? orientedBounds(picture.bitmap, activeState.transform.quarters)
      : { width: exportPlan.width, height: exportPlan.height };
    const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(targetBounds.width, targetBounds.height));
    const drawW = Math.max(1, Math.round(targetBounds.width * scale));
    const drawH = Math.max(1, Math.round(targetBounds.height * scale));

    setRendering(true);

    void (async () => {
      let piece: ImageBitmap | null = null;
      let rendered: HTMLCanvasElement | OffscreenCanvas | null = null;
      try {
        if (showFullFrameForCrop) {
          rendered = renderToCanvas(picture.bitmap, {
            width: drawW,
            height: drawH,
            rotate: activeState.transform.quarters * 90,
            flipH: activeState.transform.flipH,
            flipV: activeState.transform.flipV,
            smoothing: true,
          });
        } else {
          piece = await createImageBitmap(
            picture.bitmap,
            exportPlan.piece.x,
            exportPlan.piece.y,
            exportPlan.piece.width,
            exportPlan.piece.height,
          );
          if (ticket !== renderTicketRef.current) return;
          rendered = renderToCanvas(piece, {
            width: drawW,
            height: drawH,
            rotate: exportPlan.rotate,
            flipH: exportPlan.flipH,
            flipV: exportPlan.flipV,
            smoothing: true,
          });
        }
        if (ticket !== renderTicketRef.current) return;

        // Before canvas (for comparison toggle)
        if (comparing && beforeCanvasRef.current) {
          beforeCanvasRef.current.width = drawW;
          beforeCanvasRef.current.height = drawH;
          const bCtx = context2d(beforeCanvasRef.current);
          bCtx.clearRect(0, 0, drawW, drawH);
          bCtx.drawImage(rendered as CanvasImageSource, 0, 0, drawW, drawH);
        }

        canvas.width = drawW;
        canvas.height = drawH;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new ToolError(s.noDrawingContext);
        ctx.clearRect(0, 0, drawW, drawH);
        ctx.drawImage(rendered as CanvasImageSource, 0, 0, drawW, drawH);

        if (hasPixelPipelineChanges(activeState.adjust, activeState.filters)) {
          const imgData = ctx.getImageData(0, 0, drawW, drawH);
          const pixels: Pixels = { data: imgData.data, width: drawW, height: drawH };
          const processed = applyPhotoPipeline(pixels, activeState.adjust, activeState.filters);
          if (ticket !== renderTicketRef.current) return;
          ctx.putImageData(new ImageData(processed.data, drawW, drawH), 0, 0);
        }

        if (!showFullFrameForCrop && activeState.annotate.text.trim()) {
          drawAnnotationOverlay(ctx, drawW, drawH, activeState.annotate);
        }
      } catch (caught) {
        if (ticket === renderTicketRef.current && !isAbortError(caught)) {
          setError(caught);
        }
      } finally {
        piece?.close();
        if (rendered) releaseCanvas(rendered);
        if (ticket === renderTicketRef.current) setRendering(false);
      }
    })();
  }, [picture, exportPlan, activeState, values.tab, comparing]);

  async function makeExportBlob(): Promise<Blob> {
    if (!picture || !exportPlan) throw new ToolError(s.invalidDimensions);
    checkPipelineSize({ width: exportPlan.width, height: exportPlan.height }, maxCanvasPixels());
    const piece = await createImageBitmap(
      picture.bitmap,
      exportPlan.piece.x,
      exportPlan.piece.y,
      exportPlan.piece.width,
      exportPlan.piece.height,
    );
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = renderToCanvas(piece, {
        width: exportPlan.width,
        height: exportPlan.height,
        rotate: exportPlan.rotate,
        flipH: exportPlan.flipH,
        flipV: exportPlan.flipV,
        smoothing: exportPlan.reduced,
        background: outType === 'image/jpeg' ? '#ffffff' : undefined,
      }) as HTMLCanvasElement;

      const ctx = canvas.getContext('2d');
      if (!ctx) throw new ToolError(s.noDrawingContext);

      if (hasPixelPipelineChanges(activeState.adjust, activeState.filters)) {
        const imgData = ctx.getImageData(0, 0, exportPlan.width, exportPlan.height);
        const pixels: Pixels = {
          data: imgData.data,
          width: exportPlan.width,
          height: exportPlan.height,
        };
        const total = exportPlan.width * exportPlan.height;
        const processed =
          total <= MAIN_THREAD_PIXELS
            ? applyPhotoPipeline(pixels, activeState.adjust, activeState.filters)
            : await worker.run((api) =>
                api.process(
                  transfer(pixels, [pixels.data.buffer]),
                  activeState.adjust,
                  activeState.filters,
                ),
              );
        ctx.putImageData(new ImageData(processed.data, exportPlan.width, exportPlan.height), 0, 0);
      }

      if (activeState.annotate.text.trim()) {
        drawAnnotationOverlay(ctx, exportPlan.width, exportPlan.height, activeState.annotate);
      }

      return await encodeCanvas(canvas, { type: outType, quality: values.quality });
    } finally {
      piece.close();
      if (canvas) releaseCanvas(canvas);
    }
  }

  if (loading && !picture) {
    return <ProgressBar value={null} label={s.openingPhoto} />;
  }

  if (!picture || !exportPlan) {
    return error ? <ErrorNotice error={error} /> : null;
  }

  const crop = clampCropRect(activeState.transform.crop, bounds);
  const ratio = aspectRatioOf(activeState.transform.aspect, activeState.transform.swapped);
  const cropPercent = {
    left: (crop.x / bounds.width) * 100,
    top: (crop.y / bounds.height) * 100,
    width: (crop.width / bounds.width) * 100,
    height: (crop.height / bounds.height) * 100,
  };

  function updateTransform(nextTransform: EditState['transform']) {
    commitState({ ...activeState, transform: nextTransform });
  }

  function updateAdjust(patch: Partial<AdjustState>, commit = false) {
    const next = { ...activeState, adjust: { ...activeState.adjust, ...patch } };
    if (commit) commitState(next);
    else previewLive(next);
  }

  function updateFilters(patch: Partial<FiltersState>, commit = false) {
    const next = { ...activeState, filters: { ...activeState.filters, ...patch } };
    if (commit) commitState(next);
    else previewLive(next);
  }

  function updateAnnotate(patch: Partial<AnnotateState>, commit = true) {
    const next = { ...activeState, annotate: { ...activeState.annotate, ...patch } };
    if (commit) commitState(next);
    else previewLive(next);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 py-2.5">
        <div role="tablist" aria-label={s.tabLabel} className="flex flex-wrap gap-1.5">
          {fields.tab.options.map((opt) => {
            const active = values.tab === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => set('tab', opt.value)}
                className={buttonClass(active ? 'primary' : 'secondary', 'sm')}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <IconButton
            label={s.undo}
            caption={s.undo}
            icon={<Undo2 aria-hidden="true" />}
            disabled={!canUndo(history)}
            onClick={handleUndo}
          />
          <IconButton
            label={s.redo}
            caption={s.redo}
            icon={<Redo2 aria-hidden="true" />}
            disabled={!canRedo(history)}
            onClick={handleRedo}
          />
          <Button
            size="sm"
            variant={comparing ? 'primary' : 'secondary'}
            aria-pressed={comparing}
            icon={<Columns2 aria-hidden="true" />}
            onClick={() => setComparing((c) => !c)}
          >
            {s.compareToggle}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleResetAll}>
            {s.resetAll}
          </Button>
        </div>
      </Card>

      {error ? <ErrorNotice error={error} /> : null}
      {picture.warning ? (
        <Notice tone="warn" title={s.warningTitle}>
          {picture.warning}
        </Notice>
      ) : null}
      {picture.animated ? <Notice tone="info">{s.animatedNotice}</Notice> : null}
      {exportPlan.reduced ? (
        <Notice tone="warn">
          {s.reducedNotice(
            exportPlan.width,
            exportPlan.height,
            formatNumber(maxCanvasPixels() / 1e6, 1),
          )}
        </Notice>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,21rem)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <Pane
            title={s.stageTitle}
            flush
            actions={
              <div className="flex items-center gap-2">
                {rendering ? <Spinner /> : null}
                <IconButton
                  label={s.closePhoto}
                  icon={<X aria-hidden="true" />}
                  onClick={onClose}
                />
              </div>
            }
            footer={
              <span className="truncate">
                {s.sourceFooter(
                  picture.name,
                  picture.bitmap.width,
                  picture.bitmap.height,
                  exportPlan.width,
                  exportPlan.height,
                )}
              </span>
            }
          >
            <div className="checker relative flex min-h-[18rem] items-center justify-center overflow-hidden p-4">
              <div className="relative inline-block max-w-full">
                {comparing ? (
                  <canvas
                    ref={beforeCanvasRef}
                    className="block max-h-[62vh] w-auto max-w-full rounded shadow-sm"
                  />
                ) : null}
                <canvas
                  ref={previewCanvasRef}
                  role="img"
                  aria-label={s.stageAlt(picture.name, exportPlan.width, exportPlan.height)}
                  className={cx(
                    'block max-h-[62vh] w-auto max-w-full rounded shadow-sm',
                    comparing && 'absolute inset-0 size-full',
                  )}
                  style={comparing ? { clipPath: code`inset(0 0 0 ${splitPos}%)` } : undefined}
                />

                {comparing ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent"
                    style={{ left: code`${splitPos}%` }}
                  />
                ) : null}

                {values.tab === 'crop' && !comparing ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute border-2 border-accent shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]"
                    style={{
                      left: code`${cropPercent.left}%`,
                      top: code`${cropPercent.top}%`,
                      width: code`${cropPercent.width}%`,
                      height: code`${cropPercent.height}%`,
                    }}
                  />
                ) : null}
              </div>
            </div>

            {comparing ? (
              <div className="border-t border-line px-4 py-3">
                <Slider
                  label={s.compareSplit}
                  value={splitPos}
                  min={0}
                  max={100}
                  step={1}
                  unit={s.percentUnit}
                  onChange={setSplitPos}
                />
              </div>
            ) : null}
          </Pane>

          <Dropzone
            compact
            accept={runtime?.files?.accept ?? ['image/*']}
            multiple={false}
            title={s.replacePhoto}
            hint={s.dropHint}
            onFiles={([file]) => openFile(file)}
          />

          <LazyResultBar
            status="done"
            label={s.resultLabel}
            headline={s.exportHeadline}
            detail={s.exportDetail(exportPlan.width, exportPlan.height, ENCODE_INFO[outType].label)}
            image={{
              filename: editedFilename(picture.name, outType),
              blob: makeExportBlob,
              version: settledExportKey,
            }}
            next={runtime?.next}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {values.tab === 'crop' ? (
            <Pane title={s.tabCrop}>
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label={s.aspectLabel}>
                  {ASPECT_PRESETS.map((preset) => {
                    const active = activeState.transform.aspect === preset;
                    const label = preset === 'free' ? s.aspectFree : preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const nextRatio = aspectRatioOf(preset, false);
                          updateTransform({
                            ...activeState.transform,
                            aspect: preset,
                            swapped: false,
                            crop: fitCropAspect(crop, bounds, nextRatio),
                          });
                        }}
                        className={buttonClass(active ? 'primary' : 'secondary', 'sm', 'font-mono')}
                      >
                        {label}
                      </button>
                    );
                  })}
                  <IconButton
                    label={s.swapAspect}
                    icon={<ArrowLeftRight aria-hidden="true" />}
                    disabled={
                      activeState.transform.aspect === 'free' ||
                      activeState.transform.aspect === '1:1'
                    }
                    onClick={() => {
                      const swapped = swapAspectChoice(
                        activeState.transform.aspect,
                        activeState.transform.swapped,
                      );
                      const nextRatio = aspectRatioOf(swapped.aspect, swapped.swapped);
                      updateTransform({
                        ...activeState.transform,
                        aspect: swapped.aspect,
                        swapped: swapped.swapped,
                        crop: fitCropAspect(crop, bounds, nextRatio),
                      });
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  <IconButton
                    label={s.rotateLeft}
                    icon={<RotateCcw aria-hidden="true" />}
                    onClick={() =>
                      updateTransform(rotateTransform(activeState.transform, picture.bitmap, -1))
                    }
                  />
                  <IconButton
                    label={s.rotateRight}
                    icon={<RotateCw aria-hidden="true" />}
                    onClick={() =>
                      updateTransform(rotateTransform(activeState.transform, picture.bitmap, 1))
                    }
                  />
                  <IconButton
                    label={s.flipH}
                    icon={<FlipHorizontal2 aria-hidden="true" />}
                    onClick={() =>
                      updateTransform(mirrorTransform(activeState.transform, picture.bitmap, 'h'))
                    }
                  />
                  <IconButton
                    label={s.flipV}
                    icon={<FlipVertical2 aria-hidden="true" />}
                    onClick={() =>
                      updateTransform(mirrorTransform(activeState.transform, picture.bitmap, 'v'))
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <NumberInput
                    label={s.cropX}
                    value={crop.x}
                    min={0}
                    max={bounds.width - crop.width}
                    step={1}
                    unit={s.pxUnit}
                    onChange={(val) =>
                      updateTransform({
                        ...activeState.transform,
                        crop: setCropField(crop, 'x', val, bounds, ratio),
                      })
                    }
                  />
                  <NumberInput
                    label={s.cropY}
                    value={crop.y}
                    min={0}
                    max={bounds.height - crop.height}
                    step={1}
                    unit={s.pxUnit}
                    onChange={(val) =>
                      updateTransform({
                        ...activeState.transform,
                        crop: setCropField(crop, 'y', val, bounds, ratio),
                      })
                    }
                  />
                  <NumberInput
                    label={s.cropWidth}
                    value={crop.width}
                    min={1}
                    max={bounds.width}
                    step={1}
                    unit={s.pxUnit}
                    onChange={(val) =>
                      updateTransform({
                        ...activeState.transform,
                        crop: setCropField(crop, 'width', val, bounds, ratio),
                      })
                    }
                  />
                  <NumberInput
                    label={s.cropHeight}
                    value={crop.height}
                    min={1}
                    max={bounds.height}
                    step={1}
                    unit={s.pxUnit}
                    onChange={(val) =>
                      updateTransform({
                        ...activeState.transform,
                        crop: setCropField(crop, 'height', val, bounds, ratio),
                      })
                    }
                  />
                </div>

                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    updateTransform({
                      quarters: 0,
                      flipH: false,
                      flipV: false,
                      aspect: 'free',
                      swapped: false,
                      crop: {
                        x: 0,
                        y: 0,
                        width: picture.bitmap.width,
                        height: picture.bitmap.height,
                      },
                    })
                  }
                >
                  {s.resetTransform}
                </Button>
              </div>
            </Pane>
          ) : null}

          {values.tab === 'adjust' ? (
            <Pane title={s.tabAdjust}>
              <div className="flex flex-col gap-3.5" onPointerUp={commitLive} onKeyUp={commitLive}>
                <Slider
                  label={s.brightness}
                  value={activeState.adjust.brightness}
                  min={-100}
                  max={100}
                  step={1}
                  onChange={(v) => updateAdjust({ brightness: v })}
                />
                <Slider
                  label={s.contrast}
                  value={activeState.adjust.contrast}
                  min={-100}
                  max={100}
                  step={1}
                  onChange={(v) => updateAdjust({ contrast: v })}
                />
                <Slider
                  label={s.saturation}
                  value={activeState.adjust.saturation}
                  min={-100}
                  max={100}
                  step={1}
                  onChange={(v) => updateAdjust({ saturation: v })}
                />
                <Slider
                  label={s.exposure}
                  value={activeState.adjust.exposure}
                  min={-100}
                  max={100}
                  step={1}
                  onChange={(v) => updateAdjust({ exposure: v })}
                />
                <Slider
                  label={s.temperature}
                  value={activeState.adjust.temperature}
                  min={-100}
                  max={100}
                  step={1}
                  onChange={(v) => updateAdjust({ temperature: v })}
                />
                <Slider
                  label={s.gamma}
                  value={activeState.adjust.gamma}
                  min={0.2}
                  max={3}
                  step={0.05}
                  onChange={(v) => updateAdjust({ gamma: v })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => commitState({ ...activeState, adjust: { ...DEFAULT_ADJUST } })}
                >
                  {s.resetAdjust}
                </Button>
              </div>
            </Pane>
          ) : null}

          {values.tab === 'filters' ? (
            <Pane title={s.tabFilters}>
              <div className="flex flex-col gap-3.5" onPointerUp={commitLive} onKeyUp={commitLive}>
                <Select
                  label={s.presetLabel}
                  value={activeState.filters.preset}
                  options={[
                    { value: 'none', label: s.presetNone },
                    { value: 'noir', label: s.presetNoir },
                    { value: 'warm', label: s.presetWarm },
                    { value: 'matte', label: s.presetMatte },
                    { value: 'fade', label: s.presetFade },
                    { value: 'vivid', label: s.presetVivid },
                  ]}
                  onChange={(val) => updateFilters({ preset: val as FilterPreset }, true)}
                />
                {activeState.filters.preset !== 'none' ? (
                  <Slider
                    label={s.presetIntensity}
                    value={activeState.filters.presetIntensity}
                    min={0}
                    max={100}
                    step={1}
                    unit={s.percentUnit}
                    onChange={(v) => updateFilters({ presetIntensity: v })}
                  />
                ) : null}
                <Toggle
                  label={s.grayscale}
                  checked={activeState.filters.grayscale}
                  onChange={(v) => updateFilters({ grayscale: v }, true)}
                />
                <Slider
                  label={s.sepia}
                  value={activeState.filters.sepia}
                  min={0}
                  max={100}
                  step={1}
                  unit={s.percentUnit}
                  onChange={(v) => updateFilters({ sepia: v })}
                />
                <Toggle
                  label={s.duotone}
                  checked={activeState.filters.duotone}
                  onChange={(v) => updateFilters({ duotone: v }, true)}
                />
                {activeState.filters.duotone ? (
                  <div className="grid grid-cols-2 gap-3">
                    <ColorInput
                      label={s.duotoneShadow}
                      value={activeState.filters.duotoneShadow}
                      onChange={(v) => updateFilters({ duotoneShadow: v }, true)}
                    />
                    <ColorInput
                      label={s.duotoneHighlight}
                      value={activeState.filters.duotoneHighlight}
                      onChange={(v) => updateFilters({ duotoneHighlight: v }, true)}
                    />
                  </div>
                ) : null}
                <Slider
                  label={s.blur}
                  value={activeState.filters.blur}
                  min={0}
                  max={20}
                  step={0.5}
                  unit={s.pxUnit}
                  onChange={(v) => updateFilters({ blur: v })}
                />
                <Slider
                  label={s.sharpen}
                  value={activeState.filters.sharpen}
                  min={0}
                  max={100}
                  step={1}
                  unit={s.percentUnit}
                  onChange={(v) => updateFilters({ sharpen: v })}
                />
                <Slider
                  label={s.vignette}
                  value={activeState.filters.vignette}
                  min={0}
                  max={100}
                  step={1}
                  unit={s.percentUnit}
                  onChange={(v) => updateFilters({ vignette: v })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => commitState({ ...activeState, filters: { ...DEFAULT_FILTERS } })}
                >
                  {s.resetFilters}
                </Button>
              </div>
            </Pane>
          ) : null}

          {values.tab === 'annotate' ? (
            <Pane title={s.tabAnnotate}>
              <div className="flex flex-col gap-3.5" onPointerUp={commitLive} onKeyUp={commitLive}>
                <TextInput
                  label={s.textLabel}
                  value={activeState.annotate.text}
                  placeholder={s.textPlaceholder}
                  onChange={(v) => updateAnnotate({ text: v }, true)}
                />
                <Select
                  label={s.fontLabel}
                  value={activeState.annotate.font}
                  options={[
                    { value: 'sans', label: s.fontSans },
                    { value: 'serif', label: s.fontSerif },
                    { value: 'mono', label: s.fontMono },
                    { value: 'display', label: s.fontDisplay },
                    { value: 'handwriting', label: s.fontHandwriting },
                  ]}
                  onChange={(v) => updateAnnotate({ font: v as FontFamily }, true)}
                />
                <Slider
                  label={s.fontSize}
                  value={activeState.annotate.fontSize}
                  min={12}
                  max={160}
                  step={1}
                  unit={s.pxUnit}
                  onChange={(v) => updateAnnotate({ fontSize: v }, false)}
                />
                <ColorInput
                  label={s.textColor}
                  value={activeState.annotate.color}
                  onChange={(v) => updateAnnotate({ color: v }, true)}
                />
                <div className="flex flex-wrap gap-4">
                  <Toggle
                    label={s.bold}
                    checked={activeState.annotate.bold}
                    onChange={(v) => updateAnnotate({ bold: v }, true)}
                  />
                  <Toggle
                    label={s.italic}
                    checked={activeState.annotate.italic}
                    onChange={(v) => updateAnnotate({ italic: v }, true)}
                  />
                </div>
                <Select
                  label={s.positionLabel}
                  value={activeState.annotate.position}
                  options={[
                    { value: 'top-left', label: s.posTopLeft },
                    { value: 'top', label: s.posTopCenter },
                    { value: 'top-right', label: s.posTopRight },
                    { value: 'center', label: s.posCenter },
                    { value: 'bottom-left', label: s.posBottomLeft },
                    { value: 'bottom', label: s.posBottomCenter },
                    { value: 'bottom-right', label: s.posBottomRight },
                  ]}
                  onChange={(v) => updateAnnotate({ position: v as Position }, true)}
                />
                <Segmented<TextAlign>
                  label={s.alignLabel}
                  value={activeState.annotate.align}
                  options={[
                    { value: 'left', label: s.alignLeft },
                    { value: 'center', label: s.alignCenter },
                    { value: 'right', label: s.alignRight },
                  ]}
                  onChange={(v) => updateAnnotate({ align: v }, true)}
                />
                <Toggle
                  label={s.backdrop}
                  checked={activeState.annotate.backdrop}
                  onChange={(v) => updateAnnotate({ backdrop: v }, true)}
                />
                {activeState.annotate.backdrop ? (
                  <ColorInput
                    label={s.backdropColor}
                    value={activeState.annotate.backdropColor}
                    onChange={(v) => updateAnnotate({ backdropColor: v }, true)}
                  />
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => commitState({ ...activeState, annotate: { ...DEFAULT_ANNOTATE } })}
                >
                  {s.resetAnnotate}
                </Button>
              </div>
            </Pane>
          ) : null}

          <Pane title={s.saveAs}>
            <div className="flex flex-col gap-3">
              <Select
                label={s.saveAs}
                value={values.format}
                options={fields.format.options}
                onChange={(v) => set('format', v)}
              />
              {ENCODE_INFO[outType].lossy ? (
                <Slider
                  label={s.quality}
                  value={values.quality}
                  min={1}
                  max={100}
                  step={1}
                  unit={s.percentUnit}
                  hint={s.qualityHelp}
                  onChange={(v) => set('quality', v)}
                />
              ) : (
                <p className="text-xs text-ink-faint">{s.losslessNote}</p>
              )}
            </div>
          </Pane>
        </div>
      </div>
    </div>
  );
}
