'use client';

import { lazy, Suspense, useState } from 'react';
import {
  Dropzone,
  EmptyState,
  ErrorNotice,
  ProgressBar,
  ToolLayout,
  useInputLimits,
  useToolRuntime,
  useWebMcpTool,
} from '@/ui';
import { fields } from './options';
import { s } from './strings';

/*
 * A custom layout: the pages of the document with boxes drawn on them, a
 * search that places boxes, and a save that flattens. No shell has a page to
 * draw on. The redaction desk and the PDF reader load once a PDF is chosen, so
 * the page opens light.
 */

const Editor = lazy(() => import('./Editor'));

export default function RedactPdf() {
  const { checkFile, warnFile } = useInputLimits();
  const runtime = useToolRuntime();
  const [file, setFile] = useState<File | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);

  useWebMcpTool({
    kind: 'custom',
    fields,
    inputSchema: {
      type: 'object',
      properties: {
        file: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            mimeType: { type: 'string' },
            base64: { type: 'string' },
          },
          required: ['name', 'base64'],
          additionalProperties: false,
        },
        boxes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              page: { type: 'integer', minimum: 1 },
              x: { type: 'number', minimum: 0, maximum: 1 },
              y: { type: 'number', minimum: 0, maximum: 1 },
              width: { type: 'number', minimum: 0, maximum: 1 },
              height: { type: 'number', minimum: 0, maximum: 1 },
            },
            required: ['page', 'x', 'y', 'width', 'height'],
            additionalProperties: false,
          },
        },
      },
      required: ['file'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const f = context.decodeFile(
        input.file as { name: string; mimeType?: string; base64: string },
      );
      const tooLarge = checkFile(f);
      if (tooLarge) throw tooLarge;
      const [{ bytesToBlob, canvasToBlob, readBytes, releaseCanvas }, { openPdf }, logic] =
        await Promise.all([import('@/lib/files'), import('@/lib/vendor/pdfjs'), import('./logic')]);
      const data = await readBytes(f);
      const dpi = logic.chosenDpi(context.options);
      const rawBoxes = Array.isArray(input.boxes) ? input.boxes : [];
      const boxes: Array<{
        id: string;
        page: number;
        mark: { x: number; y: number; width: number; height: number };
      }> = rawBoxes.map((b, idx) => {
        const item = (typeof b === 'object' && b !== null ? b : {}) as Record<string, unknown>;
        return {
          id: `wm-${idx}`,
          page: typeof item.page === 'number' ? Math.max(1, Math.round(item.page)) : 1,
          mark: {
            x: typeof item.x === 'number' ? item.x : 0.3,
            y: typeof item.y === 'number' ? item.y : 0.46,
            width: typeof item.width === 'number' ? item.width : 0.4,
            height: typeof item.height === 'number' ? item.height : 0.05,
          },
        };
      });
      const pdf = await openPdf(data.slice());
      try {
        const pageCount = pdf.numPages;
        logic.checkBoxes(boxes, pageCount);
        const targetPages = logic.pagesToFlatten(boxes, pageCount, context.options.flattenAll);
        const colors = logic.fillColors(context.options.fill);
        const images = [];
        for (const number of targetPages) {
          context.signal.throwIfAborted();
          const page = await pdf.getPage(number);
          let canvas: HTMLCanvasElement | null = null;
          try {
            const base = page.getViewport({ scale: 1 });
            const scale = dpi / 72;
            const viewport = page.getViewport({ scale });
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error(s.emptyTitle);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvas, canvasContext: ctx, viewport }).promise;
            const pageMarks = boxes.filter((b) => b.page === number).map((b) => b.mark);
            const rects = logic.redactionRects(pageMarks, {
              width: canvas.width,
              height: canvas.height,
            });
            ctx.fillStyle = colors.fill;
            for (const rect of rects) ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
            const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.92);
            images.push({
              page: number,
              width: base.width,
              height: base.height,
              jpeg: new Uint8Array(await jpegBlob.arrayBuffer()),
            });
          } finally {
            page.cleanup();
            releaseCanvas(canvas);
          }
        }
        const res = await logic.buildRedacted(
          data,
          pageCount,
          images,
          { stripMetadata: context.options.stripMetadata },
          { signal: context.signal },
        );
        return {
          flattened: res.flattened,
          kept: res.kept,
          outputs: [
            await context.encodeFile({
              name: logic.redactedName(f.name),
              blob: bytesToBlob(res.bytes, 'application/pdf'),
            }),
          ],
        };
      } finally {
        await pdf.loadingTask.destroy();
      }
    },
  });

  function take(files: File[]) {
    const next = files[0];
    if (!next) return;
    const tooLarge = checkFile(next);
    setRefusal(tooLarge);
    if (tooLarge) return;
    setFile(next);
  }

  if (!file) {
    return (
      <ToolLayout>
        <Dropzone
          accept={runtime?.files?.accept}
          multiple={false}
          onFiles={take}
          title={s.dropTitle}
          hint={s.dropHint}
        />
        {refusal ? <ErrorNotice error={refusal} /> : null}
        <EmptyState title={s.emptyTitle}>{s.emptyText}</EmptyState>
      </ToolLayout>
    );
  }

  return (
    <ToolLayout>
      <Suspense fallback={<ProgressBar value={null} label={s.loadingEditor} />}>
        <Editor file={file} refusal={refusal} warning={warnFile(file)} onChooseFiles={take} />
      </Suspense>
    </ToolLayout>
  );
}
