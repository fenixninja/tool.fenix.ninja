'use client';

import { useEffect, useRef, useState } from 'react';
import { decodeImage } from '@/engines/image-canvas';
import { isAbortError } from '@/lib/errors';
import { s } from '@/strings/ui/preview';
import { Card } from './primitives';

const MAX_PREVIEW_EDGE = 960;

export type DrawCanvasPreview<T> = (
  context: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  width: number,
  height: number,
  options: T,
) => void;

type DecodedPreview = {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  close: () => void;
};

/**
 * Reusable live `<canvas>` preview for file/image tools.
 *
 * Decodes `file` once into a preview-sized `ImageBitmap` (max 960 px on the
 * longest side) and redraws via `requestAnimationFrame` whenever `options`
 * change, without re-encoding blobs on every slider movement.
 */
export function ImageCanvasPreview<T>({
  file,
  options,
  draw,
}: {
  file: File;
  options: T;
  draw: DrawCanvasPreview<T>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [source, setSource] = useState<DecodedPreview | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let active: DecodedPreview | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const decoded = await decodeImage(file, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) {
          decoded.close();
          return;
        }
        const scale = Math.min(1, MAX_PREVIEW_EDGE / Math.max(decoded.width, decoded.height));
        const width = Math.max(1, Math.round(decoded.width * scale));
        const height = Math.max(1, Math.round(decoded.height * scale));
        if (scale < 1 && typeof createImageBitmap === 'function') {
          const scaled = await createImageBitmap(decoded.bitmap, {
            resizeWidth: width,
            resizeHeight: height,
            resizeQuality: 'high',
          });
          decoded.close();
          if (cancelled || controller.signal.aborted) {
            scaled.close();
            return;
          }
          active = { bitmap: scaled, width, height, close: () => scaled.close() };
        } else {
          active = {
            bitmap: decoded.bitmap,
            width: decoded.width,
            height: decoded.height,
            close: () => decoded.close(),
          };
        }
        setSource(active);
      } catch (error) {
        if (!isAbortError(error)) setSource(null);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      active?.close();
      setSource(null);
    };
  }, [file]);

  useEffect(() => {
    if (!source) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;

    const frame = requestAnimationFrame(() => {
      if (canvas.width !== source.width) canvas.width = source.width;
      if (canvas.height !== source.height) canvas.height = source.height;
      context.clearRect(0, 0, source.width, source.height);
      if (showOriginal) {
        context.drawImage(source.bitmap, 0, 0, source.width, source.height);
      } else {
        try {
          draw(context, source.bitmap, source.width, source.height, options);
        } catch {
          context.drawImage(source.bitmap, 0, 0, source.width, source.height);
        }
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [source, options, draw, showOriginal]);

  return (
    <Card className="space-y-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold tracking-wide text-ink-soft uppercase">
          {s.preview}
        </span>
        <div className="inline-flex rounded-md border border-line bg-sunken p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setShowOriginal(false)}
            className={`rounded px-2 py-0.5 font-medium transition-colors ${
              !showOriginal ? 'bg-surface text-ink shadow-xs' : 'text-ink-soft hover:text-ink'
            }`}
          >
            {s.result}
          </button>
          <button
            type="button"
            onClick={() => setShowOriginal(true)}
            className={`rounded px-2 py-0.5 font-medium transition-colors ${
              showOriginal ? 'bg-surface text-ink shadow-xs' : 'text-ink-soft hover:text-ink'
            }`}
          >
            {s.original}
          </button>
        </div>
      </div>
      <div className="flex max-h-[420px] items-center justify-center overflow-hidden rounded-lg border border-line bg-sunken/70 p-2">
        {source ? (
          <canvas
            ref={canvasRef}
            aria-label={s.previewAlt}
            className="max-h-[400px] max-w-full rounded object-contain"
          />
        ) : (
          <p className="py-12 text-xs text-ink-soft">{s.loading}</p>
        )}
      </div>
    </Card>
  );
}
