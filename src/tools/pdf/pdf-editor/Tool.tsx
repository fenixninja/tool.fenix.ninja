'use client';

import { Sparkles } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { ToolError } from '@/lib/errors';
import {
  Button,
  Dropzone,
  EmptyState,
  ErrorNotice,
  ProgressBar,
  Spinner,
  ToolLayout,
  useInputLimits,
  useToolRuntime,
  useWebMcpTool,
} from '@/ui';
import { fields } from './options';
import type { Annotation } from './logic';
import { s } from './strings';

/*
 * A custom layout: the pages of a document, and things written and drawn on
 * them by hand. No shell has a page to work on. The editor, the PDF reader and
 * the worker that writes the file load once a PDF is chosen, so the page opens
 * light.
 */

const Editor = lazy(() => import('./Editor'));

export default function PdfEditor() {
  const { checkFile, warnFile } = useInputLimits();
  const runtime = useToolRuntime();
  // Each file gets a number, so a new one starts a new editor with nothing of the last one in it.
  const [chosen, setChosen] = useState<{ file: File; turn: number } | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [making, setMaking] = useState(false);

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
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              page: { type: 'integer', minimum: 1 },
              kind: { type: 'string', enum: ['text', 'highlight', 'whiteout'] },
              text: { type: 'string' },
              x: { type: 'number', minimum: 0, maximum: 1 },
              y: { type: 'number', minimum: 0, maximum: 1 },
              width: { type: 'number', minimum: 0, maximum: 1 },
              height: { type: 'number', minimum: 0, maximum: 1 },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['file', 'edits'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const f = context.decodeFile(
        input.file as { name: string; mimeType?: string; base64: string },
      );
      const tooLarge = checkFile(f);
      if (tooLarge) throw tooLarge;
      const [{ bytesToBlob, context2d, createCanvas, readBytes, releaseCanvas }, logic] =
        await Promise.all([import('@/lib/files'), import('./logic')]);
      const bytes = await readBytes(f);
      const fonts = await logic.readFontTable();
      const rawEdits = Array.isArray(input.edits) ? input.edits : [];
      const shown = { width: 595, height: 842 };
      const measureCanvas = createCanvas(1, 1);
      const measureCtx = context2d(measureCanvas);
      const measure = logic.measureWith(fonts, (text, face, bold, size) => {
        const family = face === 'serif' ? 'serif' : face === 'mono' ? 'monospace' : 'sans-serif';
        measureCtx.font = `${bold ? '700 ' : ''}100px ${family}`;
        return (measureCtx.measureText(text).width * size) / 100;
      });
      releaseCanvas(measureCanvas);
      const sizes = new Map<number, { width: number; height: number }>();
      const annotations: Annotation[] = rawEdits.map((item, index) => {
        const entry = (typeof item === 'object' && item !== null ? item : {}) as Record<
          string,
          unknown
        >;
        const page = typeof entry.page === 'number' ? Math.max(1, Math.round(entry.page)) : 1;
        sizes.set(page, shown);
        const kind = entry.kind === 'highlight' || entry.kind === 'whiteout' ? entry.kind : 'text';
        const mark = {
          x: typeof entry.x === 'number' ? entry.x : 0.1,
          y: typeof entry.y === 'number' ? entry.y : 0.1,
          width: typeof entry.width === 'number' ? entry.width : 0.3,
          height: typeof entry.height === 'number' ? entry.height : 0.05,
        };
        if (kind === 'highlight') {
          return {
            id: `wm-${index}`,
            page,
            mark,
            kind: 'highlight',
            color: context.options.highlightColor,
          };
        }
        if (kind === 'whiteout') {
          return {
            id: `wm-${index}`,
            page,
            mark,
            kind: 'whiteout',
            color: context.options.whiteoutColor,
          };
        }
        return {
          id: `wm-${index}`,
          page,
          mark,
          kind: 'text',
          text: typeof entry.text === 'string' ? entry.text : '',
          face: context.options.font,
          size: context.options.fontSize,
          bold: context.options.bold,
          color: context.options.textColor,
          auto: true,
        };
      });
      const drawings = logic.drawPages(annotations, sizes, measure);
      const res = await logic.editPdf(bytes, drawings, [], {
        signal: context.signal,
      });
      return {
        pages: res.pages,
        hadDigitalSignature: res.hadDigitalSignature,
        outputs: [
          await context.encodeFile({
            name: logic.editedName(f.name),
            blob: bytesToBlob(res.bytes, 'application/pdf'),
          }),
        ],
      };
    },
  });

  function take(files: File[]) {
    const next = files[0];
    if (!next) return;
    const tooLarge = checkFile(next);
    setRefusal(tooLarge);
    if (tooLarge) return;
    setChosen((before) => ({ file: next, turn: (before?.turn ?? 0) + 1 }));
  }

  async function trySample() {
    setMaking(true);
    try {
      const { sampleFile } = await import('./sample');
      take([await sampleFile()]);
    } catch (cause) {
      setRefusal(new ToolError(s.sampleFailed, { cause }));
    } finally {
      setMaking(false);
    }
  }

  if (!chosen) {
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
        <EmptyState
          title={s.emptyTitle}
          actions={
            <Button
              icon={making ? <Spinner /> : <Sparkles aria-hidden="true" />}
              disabled={making}
              onClick={() => void trySample()}
            >
              {s.trySample}
            </Button>
          }
        >
          {s.emptyText}
        </EmptyState>
      </ToolLayout>
    );
  }

  return (
    <ToolLayout>
      <Suspense fallback={<ProgressBar value={null} label={s.loadingEditor} />}>
        <Editor
          key={chosen.turn}
          file={chosen.file}
          refusal={refusal}
          warning={warnFile(chosen.file)}
          onChooseFiles={take}
        />
      </Suspense>
    </ToolLayout>
  );
}
