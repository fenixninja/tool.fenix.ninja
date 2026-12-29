'use client';

import { rasterizePdf } from '@/engines/pdf-page-raster';
import { bytesToBlob, readBytes } from '@/lib/files';
import { createWorkerClient } from '@/lib/worker';
import { FileConverterShell } from '@/shells';
import type { FlattenWorkerApi } from './flatten.worker';
import { clampQuality, flattenedFileName, parseDpi } from './logic';
import { fields } from './options';
import { s } from './strings';

const worker = createWorkerClient<FlattenWorkerApi>(
  () => new Worker(new URL('./flatten.worker.ts', import.meta.url), { type: 'module' }),
);

const runSummary = new WeakMap<Blob, { headline: string; detail: string }>();

export default function PdfFlatten() {
  return (
    <FileConverterShell
      fields={fields}
      actionLabel={s.action}
      dropTitle={s.dropTitle}
      dropHint={s.dropHint}
      zipName={s.zipName}
      headline={({ outputs }) => {
        const first = outputs[0]?.blob;
        return first ? runSummary.get(first) : undefined;
      }}
      convert={async (file, options, { signal, progress }) => {
        if (options.mode === 'vector') {
          progress(null, s.flatteningVector);
          const result = await worker.run((api) => api.flatten(file), signal);
          const blob = bytesToBlob(result.bytes, 'application/pdf');
          runSummary.set(blob, {
            headline: s.doneHeadline(result.pageCount),
            detail: s.vectorDetail(
              result.flattenedFields,
              result.flattenedAnnotations + result.strippedAnnotations,
              result.keptLinks,
            ),
          });
          return { name: flattenedFileName(file.name), blob };
        }

        const dpi = parseDpi(options.dpi);
        const quality = clampQuality(options.quality);
        progress(null, s.loading);
        const bytes = await readBytes(file);
        signal.throwIfAborted();
        const result = await rasterizePdf(bytes, {
          dpi,
          encoding: { kind: 'jpeg', quality },
          signal,
          onProgress: (event) => {
            if (event.stage === 'loading') progress(null, s.loading);
            else if (event.stage === 'page') {
              progress((event.page - 1) / event.pages, s.pageOf(event.page, event.pages));
            } else {
              progress(null, s.saving);
            }
          },
        });
        const blob = bytesToBlob(result.bytes, 'application/pdf');
        runSummary.set(blob, {
          headline: s.doneHeadline(result.pageCount),
          detail: s.rasterDetail(dpi, result.reducedPages.length),
        });
        return { name: flattenedFileName(file.name), blob };
      }}
    />
  );
}
