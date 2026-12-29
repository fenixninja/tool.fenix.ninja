'use client';

import { ImageUp, Sparkles } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import {
  Button,
  Dropzone,
  EmptyState,
  ErrorNotice,
  ProgressBar,
  ToolLayout,
  useInputLimits,
  useToolRuntime,
} from '@/ui';
import { s } from './strings';

const Workbench = lazy(() => import('./Workbench'));

export default function PhotoEditor() {
  const { checkFile } = useInputLimits();
  const runtime = useToolRuntime();
  const [chosen, setChosen] = useState<{
    file: File | null;
    sampleTurn: number;
    turn: number;
  } | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);

  function take(files: File[]) {
    const next = files[0];
    if (!next) return;
    const tooLarge = checkFile(next);
    setRefusal(tooLarge);
    if (tooLarge) return;
    setChosen((before) => ({ file: next, sampleTurn: 0, turn: (before?.turn ?? 0) + 1 }));
  }

  function openSample() {
    setRefusal(null);
    setChosen((before) => ({
      file: null,
      sampleTurn: (before?.sampleTurn ?? 0) + 1,
      turn: (before?.turn ?? 0) + 1,
    }));
  }

  if (!chosen) {
    return (
      <ToolLayout>
        <Dropzone
          accept={runtime?.files?.accept ?? ['image/*']}
          multiple={false}
          title={s.dropTitle}
          hint={s.dropHint}
          onFiles={take}
        />
        {refusal ? <ErrorNotice error={refusal} /> : null}
        <EmptyState
          icon={<ImageUp aria-hidden="true" />}
          title={s.emptyTitle}
          actions={
            <Button icon={<Sparkles aria-hidden="true" />} onClick={openSample}>
              {s.useSample}
            </Button>
          }
        >
          {s.emptyDescription}
        </EmptyState>
      </ToolLayout>
    );
  }

  return (
    <ToolLayout>
      <Suspense fallback={<ProgressBar value={null} label={s.loadingWorkbench} />}>
        <Workbench
          key={chosen.turn}
          initialFile={chosen.file}
          initialSampleTurn={chosen.sampleTurn}
          onClose={() => {
            setChosen(null);
            setRefusal(null);
          }}
        />
      </Suspense>
    </ToolLayout>
  );
}
