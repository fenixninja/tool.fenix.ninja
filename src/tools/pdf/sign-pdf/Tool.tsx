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
 * A custom layout: a signature made on one side, the pages of the document on
 * the other, and pictures placed on them by hand. No shell has a page to place
 * things on. The signing desk, the PDF reader and the ink engine load once a
 * PDF is chosen, so the page opens light.
 */

const Editor = lazy(() => import('./Editor'));

export default function SignPdf() {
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
        text: { type: 'string' },
        page: { type: 'integer', minimum: 1, default: 1 },
        x: { type: 'number', minimum: 0, maximum: 1, default: 0.53 },
        y: { type: 'number', minimum: 0, maximum: 1, default: 0.78 },
        width: { type: 'number', minimum: 0.02, maximum: 1, default: 0.3 },
        height: { type: 'number', minimum: 0.01, maximum: 1, default: 0.08 },
      },
      required: ['file', 'text'],
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const f = context.decodeFile(
        input.file as { name: string; mimeType?: string; base64: string },
      );
      const tooLarge = checkFile(f);
      if (tooLarge) throw tooLarge;
      const [
        { bytesToBlob, canvasToBlob, context2d, createCanvas, readBytes, releaseCanvas },
        logic,
      ] = await Promise.all([import('@/lib/files'), import('./logic')]);
      const data = await readBytes(f);
      const name = logic.cleanName(typeof input.text === 'string' ? input.text : '');
      const canvas = createCanvas(logic.PAD.width, logic.PAD.height);
      let pngBytes: Uint8Array;
      try {
        const ctx = context2d(canvas);
        ctx.font = logic.typedFont(context.options.style, 160);
        ctx.fillStyle = logic.INKS[context.options.ink];
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name, logic.PAD.width / 2, logic.PAD.height / 2);
        const pngBlob = await canvasToBlob(canvas, 'image/png');
        pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
      } finally {
        releaseCanvas(canvas);
      }
      const page = typeof input.page === 'number' ? Math.max(1, Math.round(input.page)) : 1;
      const mark = {
        x: typeof input.x === 'number' ? input.x : 0.53,
        y: typeof input.y === 'number' ? input.y : 0.78,
        width: typeof input.width === 'number' ? input.width : 0.3,
        height: typeof input.height === 'number' ? input.height : 0.08,
      };
      const res = await logic.signPdf(data, [pngBytes], [{ page, mark, image: 0 }], {
        signal: context.signal,
      });
      return {
        placed: res.placed,
        pages: res.pages,
        hadDigitalSignature: res.hadDigitalSignature,
        outputs: [
          await context.encodeFile({
            name: logic.signedName(f.name),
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
