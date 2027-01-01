'use client';

import { Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  Dropzone,
  ErrorNotice,
  Pane,
  preloadResultBar,
  Spinner,
  ToolLayout,
  useInputLimits,
  useToolRuntime,
  useWebMcpTool,
} from '@/ui';
import { fields } from './options';
import { loadBench, readyBench, type Bench } from './bench';
import { s } from './strings';
import type { TraceRequest } from './Workbench';

/**
 * The page as it opens: where to drop a picture, and a sample to try. The workbench that traces
 * is fetched at the first sign it will be wanted and takes over from the first picture on.
 */
export default function ImageToSvgTracer() {
  const runtime = useToolRuntime();
  const { checkFile } = useInputLimits();
  const [bench, setBench] = useState<Bench | null>(readyBench);
  const [request, setRequest] = useState<TraceRequest | null>(null);
  const [error, setError] = useState<unknown>(null);
  const asked = useRef(0);
  const sample = useRef<HTMLCanvasElement>(null);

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
      },
      additionalProperties: false,
    },
    execute: async (input, context) => {
      const [
        { traceImage },
        { planWorkSize, svgName },
        { decodeBitmap, releaseCanvas, renderToCanvas },
        { context2d, createCanvas },
      ] = await Promise.all([
        import('./logic'),
        import('./plan'),
        import('@/engines/image-canvas'),
        import('@/lib/files'),
      ]);
      let sourceCanvas: ReturnType<typeof createCanvas> | null = null;
      let workCanvas: ReturnType<typeof createCanvas> | null = null;
      let name = s.sampleName;
      try {
        let sourceSize: { width: number; height: number };
        if (
          typeof input.file === 'object' &&
          input.file !== null &&
          'name' in input.file &&
          'base64' in input.file
        ) {
          const file = context.decodeFile(
            input.file as { name: string; mimeType?: string; base64: string },
          );
          const refusal = checkFile(file);
          if (refusal) throw refusal;
          name = file.name;
          const bitmap = await decodeBitmap(file, { signal: context.signal });
          try {
            sourceSize = { width: bitmap.width, height: bitmap.height };
            sourceCanvas = renderToCanvas(bitmap, sourceSize);
          } finally {
            bitmap.close();
          }
        } else {
          const { drawSample, SAMPLE_SIZE } = await import('./sample');
          sourceSize = SAMPLE_SIZE;
          sourceCanvas = createCanvas(SAMPLE_SIZE.width, SAMPLE_SIZE.height);
          drawSample(context2d(sourceCanvas));
        }

        const work = planWorkSize(sourceSize);
        workCanvas =
          work.width === sourceSize.width && work.height === sourceSize.height
            ? sourceCanvas
            : renderToCanvas(sourceCanvas, { width: work.width, height: work.height });
        const pixels = context2d(workCanvas).getImageData(0, 0, work.width, work.height).data;
        const traced = traceImage(
          { data: pixels, width: work.width, height: work.height },
          context.options,
        );
        const blob = new Blob([traced.svg], { type: 'image/svg+xml' });
        return {
          svg: traced.svg,
          width: traced.width,
          height: traced.height,
          paths: traced.paths,
          outputs: [await context.encodeFile({ name: svgName(name), blob })],
        };
      } finally {
        if (workCanvas && workCanvas !== sourceCanvas) releaseCanvas(workCanvas);
        releaseCanvas(sourceCanvas);
      }
    },
  });

  /** Fetches the workbench once. Asked for when the pointer or the focus reaches the tool. */
  async function wantBench() {
    if (bench) return;
    try {
      setBench(await loadBench());
      setError(null);
    } catch (caught) {
      setError(caught);
    }
  }

  /** Traces a file, or the sample when there is none. */
  function trace(file: File | null) {
    asked.current += 1;
    setRequest({ id: asked.current, file });
    // A result is on its way: the bar that will hold it is fetched alongside the workbench.
    preloadResultBar();
    void wantBench();
  }

  // The sample is shown as a picture from the start: it is what "Trace the sample" will trace.
  useEffect(() => {
    let gone = false;
    void import('./sample').then(({ drawSample, SAMPLE_SIZE }) => {
      const canvas = sample.current;
      const context = canvas?.getContext('2d');
      if (gone || !canvas || !context) return;
      canvas.width = SAMPLE_SIZE.width;
      canvas.height = SAMPLE_SIZE.height;
      drawSample(context);
    });
    return () => {
      gone = true;
    };
  }, []);

  const dropzone = (
    <Dropzone
      accept={runtime?.files?.accept ?? ['image/*']}
      multiple={false}
      compact
      title={s.dropTitle}
      hint={s.dropHint}
      onFiles={([file]) => file && trace(file)}
    />
  );

  if (bench && request) {
    return <bench.Workbench request={request} dropzone={dropzone} onSample={() => trace(null)} />;
  }

  return (
    <ToolLayout>
      {dropzone}
      {error ? <ErrorNotice error={error} /> : null}
      <div
        className="flex min-w-0 flex-col"
        onPointerEnter={() => void wantBench()}
        onFocus={() => void wantBench()}
      >
        <Pane title={s.preview} flush>
          <div className="checker flex flex-col items-center gap-4 px-4 py-8 text-center sm:py-10">
            <canvas
              ref={sample}
              role="img"
              aria-label={s.sampleAlt}
              width={720}
              height={720}
              className="block aspect-square w-full max-w-64 rounded-md bg-surface shadow-lift"
            />
            <div className="flex max-w-md flex-col items-center gap-3 rounded-lg bg-surface/90 px-4 py-3">
              <p className="text-sm text-ink-soft">{s.startNote}</p>
              {request ? (
                <p role="status" className="flex items-center gap-2 text-sm text-ink-soft">
                  <Spinner />
                  {request.file ? s.opening : s.tracing}
                </p>
              ) : (
                <Button
                  variant="primary"
                  size="lg"
                  icon={<Sparkles aria-hidden="true" />}
                  onClick={() => trace(null)}
                >
                  {s.traceSample}
                </Button>
              )}
            </div>
          </div>
        </Pane>
      </div>
    </ToolLayout>
  );
}
