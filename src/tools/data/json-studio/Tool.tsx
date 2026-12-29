'use client';

import { Code2, Eraser, Sparkles } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import type { ToolError } from '@/lib/errors';
import { readText } from '@/lib/files';
import {
  Button,
  buttonClass,
  Card,
  Dropzone,
  EmptyState,
  ErrorNotice,
  IconButton,
  Pane,
  ProgressBar,
  TextArea,
  ToolLayout,
  useFieldValues,
  useInputLimits,
  useToolRuntime,
  useToolTextTarget,
} from '@/ui';
import { fields } from './options';
import { s } from './strings';

const Workbench = lazy(() => import('./Workbench'));

export default function JsonStudio() {
  const { values, set } = useFieldValues(fields);
  const { checkText, checkTextFile } = useInputLimits();
  const runtime = useToolRuntime();
  const [input, setInput] = useState('');
  const [refusal, setRefusal] = useState<ToolError | null>(null);
  const [activated, setActivated] = useState(false);
  const [codeEditor, setCodeEditor] = useState(false);

  function takeText(next: string) {
    const tooLarge = checkText(next);
    setRefusal(tooLarge);
    if (tooLarge) return;
    setInput(next);
    if (next.trim()) setActivated(true);
  }

  useToolTextTarget((text) => takeText(text));

  async function takeFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    const tooLarge = checkTextFile(file);
    setRefusal(tooLarge);
    if (tooLarge) return;
    const text = await readText(file);
    takeText(text);
  }

  function selectTab(nextTab: (typeof values)['tab']) {
    set('tab', nextTab);
    setActivated(true);
  }

  return (
    <ToolLayout>
      <Card className="flex flex-wrap items-center justify-between gap-3 py-2.5">
        <div role="tablist" aria-label={s.workspaceTab} className="flex flex-wrap gap-1.5">
          {fields.tab.options.map((opt) => {
            const active = values.tab === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectTab(opt.value)}
                className={buttonClass(active ? 'primary' : 'secondary', 'sm')}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            icon={<Sparkles aria-hidden="true" />}
            onClick={() => {
              setRefusal(null);
              setInput(s.sampleJson);
              setActivated(true);
            }}
          >
            {s.loadSample}
          </Button>
          <IconButton
            label={s.clearInput}
            icon={<Eraser aria-hidden="true" />}
            disabled={!input}
            onClick={() => {
              setInput('');
              setRefusal(null);
            }}
          />
        </div>
      </Card>

      <Dropzone
        compact
        accept={runtime?.files?.accept}
        multiple={false}
        title={s.dropTitle}
        hint={s.dropHint}
        onFiles={(files) => void takeFiles(files)}
      />

      {!codeEditor ? (
        <Pane
          title={s.inputTitle}
          flush
          actions={
            <Button
              size="sm"
              variant="ghost"
              icon={<Code2 aria-hidden="true" />}
              onClick={() => {
                setActivated(true);
                setCodeEditor(true);
              }}
            >
              {s.enableCodeEditor}
            </Button>
          }
        >
          <TextArea
            label={s.inputLabel}
            hideLabel
            bare
            mono
            value={input}
            onChange={takeText}
            placeholder={s.inputPlaceholder}
            className="h-56 lg:h-72"
          />
        </Pane>
      ) : null}

      {refusal ? <ErrorNotice error={refusal} /> : null}

      {activated ? (
        <Suspense fallback={<ProgressBar value={null} label={s.loadingWorkbench} />}>
          <Workbench
            input={input}
            onInputChange={takeText}
            values={values}
            onOptionChange={set}
            codeEditorRequested={codeEditor}
            onToggleCodeEditor={setCodeEditor}
          />
        </Suspense>
      ) : (
        <EmptyState
          title={s.emptyTitle}
          actions={
            <Button
              icon={<Sparkles aria-hidden="true" />}
              onClick={() => {
                setRefusal(null);
                setInput(s.sampleJson);
                setActivated(true);
              }}
            >
              {s.loadSample}
            </Button>
          }
        >
          {s.emptyDescription}
        </EmptyState>
      )}
    </ToolLayout>
  );
}
