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
} from '@/ui';
import { s } from './strings';

const Workbench = lazy(() => import('./Workbench'));

export default function PdfPresentation() {
  const { checkFile, warnFile } = useInputLimits();
  const runtime = useToolRuntime();
  const [chosen, setChosen] = useState<{ file: File; turn: number } | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [making, setMaking] = useState(false);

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
      <Suspense fallback={<ProgressBar value={null} label={s.loadingPresenter} />}>
        <Workbench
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
