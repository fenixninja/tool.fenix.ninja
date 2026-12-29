'use client';

import type { EditorView } from 'codemirror';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ChevronsDownUp,
  ChevronsUpDown,
  Play,
  Sparkles,
  ArrowLeftRight,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseJson, type JsonValue } from '@/engines/json-tree';
import { withTimeoutSignal } from '@/lib/abort';
import { cx } from '@/lib/cx';
import { ToolError } from '@/lib/errors';
import { readText } from '@/lib/files';
import { createWorkerClient } from '@/lib/worker';
import {
  Badge,
  Button,
  buttonClass,
  Card,
  CopyButton,
  Dropzone,
  EmptyState,
  ErrorNotice,
  LazyResultBar,
  Notice,
  Pane,
  preloadResultBar,
  ProgressBar,
  Readout,
  Segmented,
  Select,
  Spinner,
  TextArea,
  TextInput,
  Toggle,
  toast,
  useInputLimits,
  useLiveResult,
  useToolRuntime,
} from '@/ui';
import {
  buildTreeRows,
  checkJsonPath,
  collectExpandablePaths,
  convertJson,
  formatAndValidateJson,
  type DiffMode,
  type DiffOutcome,
  type Options,
  type QueryOutcome,
} from './logic';
import { fields } from './options';
import type { JsonStudioWorkerApi } from './query.worker';
import { s } from './strings';

const WORKER_TIMEOUT_MS = 10_000;

const worker = createWorkerClient<JsonStudioWorkerApi>(
  () => new Worker(new URL('./query.worker.ts', import.meta.url), { type: 'module' }),
);

export type WorkbenchProps = {
  input: string;
  onInputChange: (next: string) => void;
  values: Options;
  onOptionChange: <K extends keyof Options>(key: K, value: Options[K]) => void;
  codeEditorRequested: boolean;
  onToggleCodeEditor: (next: boolean) => void;
};

function CodeMirrorBox({
  value,
  onChange,
  onDisable,
}: {
  value: string;
  onChange: (next: string) => void;
  onDisable: () => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const valueRef = useRef(value);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
    valueRef.current = value;
  });

  useEffect(() => {
    let active = true;
    let instance: EditorView | null = null;
    void (async () => {
      try {
        const [{ EditorView, basicSetup }, { json }] = await Promise.all([
          import('codemirror'),
          import('@codemirror/lang-json'),
        ]);
        if (!active || !hostRef.current) return;
        instance = new EditorView({
          doc: valueRef.current,
          parent: hostRef.current,
          extensions: [
            basicSetup,
            json(),
            EditorView.contentAttributes.of({ 'aria-label': s.inputLabel }),
            EditorView.theme({
              '&': {
                fontSize: '13px',
                minHeight: '16rem',
                maxHeight: '28rem',
              },
              '.cm-scroller': {
                overflow: 'auto',
                fontFamily: 'var(--font-mono, ui-monospace, monospace)',
              },
            }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) {
                onChangeRef.current(update.state.doc.toString());
              }
            }),
          ],
        });
        viewRef.current = instance;
        setLoading(false);
      } catch {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
      viewRef.current = null;
      instance?.destroy();
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  if (failed) {
    return (
      <TextArea
        label={s.inputLabel}
        hideLabel
        bare
        mono
        value={value}
        onChange={onChange}
        placeholder={s.inputPlaceholder}
        className="h-64 lg:h-80"
      />
    );
  }

  return (
    <div className="relative">
      {loading ? (
        <div className="flex h-64 items-center justify-center gap-2 text-sm text-ink-soft">
          <Spinner />
          <span>{s.loadingEditor}</span>
        </div>
      ) : null}
      <div ref={hostRef} className={loading ? 'hidden' : 'w-full'} />
      {!loading ? (
        <div className="flex justify-end border-t border-line px-3 py-1.5">
          <Button size="sm" variant="ghost" onClick={onDisable}>
            {s.disableCodeEditor}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export default function JsonStudioWorkbench({
  input,
  onInputChange,
  values,
  onOptionChange,
  codeEditorRequested,
  onToggleCodeEditor,
}: WorkbenchProps) {
  const runtime = useToolRuntime();
  const { checkText, checkTextFile } = useInputLimits();

  // Format & Validate
  const formatResult = useMemo(() => {
    if (!input.trim()) return null;
    return formatAndValidateJson(input, { indent: values.indent, sortKeys: values.sortKeys });
  }, [input, values.indent, values.sortKeys]);

  // Tree state
  const [treeFilter, setTreeFilter] = useState('');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(['$']));
  const parsedTree = useMemo<{ value: JsonValue } | { error: unknown } | null>(() => {
    if (values.tab !== 'tree' || !input.trim()) return null;
    try {
      return { value: parseJson(input).value };
    } catch (error) {
      return { error };
    }
  }, [input, values.tab]);

  const treeRows = useMemo(() => {
    if (!parsedTree || 'error' in parsedTree) return [];
    return buildTreeRows(parsedTree.value, expandedPaths, treeFilter);
  }, [parsedTree, expandedPaths, treeFilter]);

  function toggleTreePath(path: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  function expandAllTree() {
    if (!parsedTree || 'error' in parsedTree) return;
    setExpandedPaths(collectExpandablePaths(parsedTree.value));
  }

  function collapseAllTree() {
    setExpandedPaths(new Set(['$']));
  }

  async function copyNodePath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      toast(s.treeCopiedPath(path));
    } catch {
      // Clipboard blocked in restricted contexts; ignored cleanly.
    }
  }

  // Query state
  const [jsonPath, setJsonPath] = useState('$.store.book[*].title');
  const queryJob = useMemo(
    () => (values.tab === 'query' && input.trim() ? { input, path: jsonPath } : null),
    [values.tab, input, jsonPath],
  );
  const { outcome: queryOutcome, pending: queryPending } = useLiveResult<
    typeof queryJob,
    QueryOutcome | null
  >(
    queryJob,
    async (job, signal) => {
      if (!job) return null;
      checkJsonPath(job.path);
      const { signal: limit, dispose } = withTimeoutSignal(signal, WORKER_TIMEOUT_MS);
      try {
        return await worker.run<QueryOutcome>(
          (api) => api.runJsonPathQuery(job.input, job.path),
          limit,
        );
      } catch (error) {
        if (limit.aborted && !signal.aborted) {
          throw new ToolError(s.queryTimeout, { detail: s.queryTimeoutDetail });
        }
        throw error;
      } finally {
        dispose();
      }
    },
    180,
  );

  // Diff state
  const [rightInput, setRightInput] = useState('');
  const [diffMode, setDiffMode] = useState<DiffMode>('structural');
  const [diffRefusal, setDiffRefusal] = useState<ToolError | null>(null);
  const diffJob = useMemo(
    () =>
      values.tab === 'diff' && input.trim() && rightInput.trim()
        ? { left: input, right: rightInput, mode: diffMode }
        : null,
    [values.tab, input, rightInput, diffMode],
  );
  const { outcome: diffOutcome, pending: diffPending } = useLiveResult<
    typeof diffJob,
    DiffOutcome | null
  >(
    diffJob,
    async (job, signal) => {
      if (!job) return null;
      const { signal: limit, dispose } = withTimeoutSignal(signal, WORKER_TIMEOUT_MS);
      try {
        return await worker.run<DiffOutcome>(
          (api) => api.compareJsonDocuments(job.left, job.right, job.mode),
          limit,
        );
      } finally {
        dispose();
      }
    },
    200,
  );

  function takeRightText(next: string) {
    const refused = checkText(next);
    setDiffRefusal(refused);
    if (!refused) setRightInput(next);
  }

  async function takeRightFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    const refused = checkTextFile(file);
    setDiffRefusal(refused);
    if (refused) return;
    const text = await readText(file);
    takeRightText(text);
  }

  // Convert state
  const convertJob = useMemo(
    () =>
      values.tab === 'convert' && input.trim()
        ? {
            input,
            target: values.target,
            indent: values.indent,
            sqlDialect: values.sqlDialect,
            sqlTable: values.sqlTable,
            tsRootName: values.tsRootName,
          }
        : null,
    [
      values.tab,
      input,
      values.target,
      values.indent,
      values.sqlDialect,
      values.sqlTable,
      values.tsRootName,
    ],
  );
  const { outcome: convertOutcome, pending: convertPending } = useLiveResult(
    convertJob,
    async (job) => {
      if (!job) return null;
      return await convertJson(job.input, job);
    },
    180,
  );

  useEffect(() => {
    if (input.trim()) preloadResultBar();
  }, [input]);

  return (
    <div className="flex flex-col gap-4">
      {codeEditorRequested ? (
        <Pane
          title={s.inputTitle}
          flush
          actions={
            <Button size="sm" variant="ghost" onClick={() => onToggleCodeEditor(false)}>
              {s.disableCodeEditor}
            </Button>
          }
        >
          <CodeMirrorBox
            value={input}
            onChange={onInputChange}
            onDisable={() => onToggleCodeEditor(false)}
          />
        </Pane>
      ) : null}

      {values.tab === 'format' ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-end justify-between gap-4 py-3">
            <Segmented
              label={s.indent}
              value={values.indent}
              options={fields.indent.options}
              onChange={(next) => onOptionChange('indent', next)}
            />
            <Toggle
              label={s.sortKeys}
              checked={values.sortKeys}
              onChange={(next) => onOptionChange('sortKeys', next)}
            />
          </Card>

          {!formatResult ? (
            <EmptyState title={s.emptyTitle}>{s.emptyDescription}</EmptyState>
          ) : !formatResult.ok ? (
            <Pane title={s.validationTitle}>
              <Readout data={formatResult.readout} />
            </Pane>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <Pane
                  title={s.formattedTitle}
                  flush
                  actions={
                    <div className="flex items-center gap-2">
                      <Badge tone={formatResult.warningCount > 0 ? 'warn' : 'ok'}>
                        {formatResult.warningCount > 0
                          ? s.validWithWarnings(formatResult.warningCount)
                          : s.validJson}
                      </Badge>
                      <CopyButton text={formatResult.output} />
                    </div>
                  }
                >
                  <TextArea
                    label={s.formattedTitle}
                    hideLabel
                    bare
                    mono
                    readOnly
                    value={formatResult.output}
                    onChange={() => {}}
                    className="h-64 lg:h-80"
                  />
                </Pane>

                <Pane title={s.validationTitle}>
                  <Readout data={formatResult.readout} />
                </Pane>
              </div>

              <LazyResultBar
                status="done"
                label={s.resultLabel}
                headline={s.formattedHeadline(values.indent === 'min')}
                text={{
                  value: formatResult.output,
                  filename: values.indent === 'min' ? 'minified.json' : 'formatted.json',
                  mime: 'application/json',
                }}
                next={runtime?.next}
              />
            </div>
          )}
        </div>
      ) : null}

      {values.tab === 'tree' ? (
        <div className="flex flex-col gap-4">
          {!input.trim() ? (
            <EmptyState title={s.emptyTitle}>{s.emptyDescription}</EmptyState>
          ) : parsedTree && 'error' in parsedTree ? (
            <ErrorNotice error={parsedTree.error} />
          ) : (
            <Pane
              title={s.treeTitle}
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ChevronsUpDown aria-hidden="true" />}
                    onClick={expandAllTree}
                  >
                    {s.treeExpandAll}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ChevronsDownUp aria-hidden="true" />}
                    onClick={collapseAllTree}
                  >
                    {s.treeCollapseAll}
                  </Button>
                </div>
              }
            >
              <div className="mb-3">
                <TextInput
                  label={s.treeFilterPlaceholder}
                  hideLabel
                  value={treeFilter}
                  onChange={setTreeFilter}
                  placeholder={s.treeFilterPlaceholder}
                />
              </div>

              {treeRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-faint">{s.treeEmptyMatch}</p>
              ) : (
                <ul className="max-h-[30rem] overflow-auto rounded-md border border-line bg-surface p-2 font-mono text-xs">
                  {treeRows.map((row) => (
                    <li key={row.path} className="flex flex-col">
                      <div
                        className="hover:bg-surface-2 flex items-center justify-between gap-2 rounded px-1.5 py-1"
                        style={{ paddingInlineStart: row.depth * 16 + 6 }}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {row.expandable ? (
                            <button
                              type="button"
                              aria-expanded={row.expanded}
                              aria-label={row.keyLabel}
                              onClick={() => toggleTreePath(row.path)}
                              className={buttonClass('ghost', 'sm', 'h-6 w-6 px-0')}
                            >
                              {row.expanded ? (
                                <ChevronDown aria-hidden="true" className="size-3.5" />
                              ) : (
                                <ChevronRight aria-hidden="true" className="size-3.5" />
                              )}
                            </button>
                          ) : (
                            <span aria-hidden="true" className="inline-block w-6 shrink-0" />
                          )}
                          <span className="font-semibold text-ink">{row.keyLabel}</span>
                          <span className="text-ink-faint">:</span>
                          <span
                            className={cx(
                              'truncate',
                              row.kind === 'string' && 'text-accent-text',
                              row.kind === 'number' && 'text-ink',
                              (row.kind === 'boolean' || row.kind === 'null') && 'text-ink-soft',
                            )}
                          >
                            {row.preview}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyNodePath(row.path)}
                          title={row.path}
                          aria-label={`${s.treeCopyPath}: ${row.path}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-soft hover:border-accent-line hover:text-ink"
                        >
                          <Copy aria-hidden="true" className="size-3" />
                          <span className="hidden sm:inline">{row.path}</span>
                        </button>
                      </div>
                      {row.truncatedNote ? (
                        <p
                          className="py-1 text-[11px] text-ink-faint"
                          style={{ paddingInlineStart: (row.depth + 1) * 16 + 24 }}
                        >
                          {row.truncatedNote}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Pane>
          )}
        </div>
      ) : null}

      {values.tab === 'query' ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-end gap-3 py-3">
            <div className="min-w-0 flex-1">
              <TextInput
                label={s.queryLabel}
                mono
                value={jsonPath}
                onChange={setJsonPath}
                placeholder={s.queryPlaceholder}
              />
            </div>
            <Badge tone="neutral">
              <Play aria-hidden="true" className="mr-1 inline size-3" />
              {s.queryRun}
            </Badge>
          </Card>

          {!input.trim() ? (
            <EmptyState title={s.emptyTitle}>{s.emptyDescription}</EmptyState>
          ) : queryPending ? (
            <ProgressBar value={null} label={s.queryTitle} />
          ) : queryOutcome && !queryOutcome.ok ? (
            <ErrorNotice error={queryOutcome.error} />
          ) : queryOutcome?.ok && queryOutcome.value ? (
            !queryOutcome.value.ok ? (
              <ErrorNotice
                error={
                  new ToolError(queryOutcome.value.message, { detail: queryOutcome.value.detail })
                }
              />
            ) : (
              <div className="flex flex-col gap-4">
                <Pane title={s.queryTitle}>
                  <Readout data={queryOutcome.value.readout} />
                </Pane>
                {queryOutcome.value.matches > 0 ? (
                  <LazyResultBar
                    status="done"
                    label={s.resultLabel}
                    headline={s.queryHeadline(queryOutcome.value.matches)}
                    text={{
                      value: queryOutcome.value.output,
                      filename: 'query-results.json',
                      mime: 'application/json',
                    }}
                    next={runtime?.next}
                  />
                ) : null}
              </div>
            )
          ) : null}
        </div>
      ) : null}

      {values.tab === 'diff' ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-center justify-between gap-3 py-3">
            <Segmented
              label={s.diffTitle}
              value={diffMode}
              options={[
                { value: 'structural', label: s.diffModeStructural },
                { value: 'unified', label: s.diffModeUnified },
              ]}
              onChange={setDiffMode}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<Sparkles aria-hidden="true" />}
                onClick={() => {
                  if (!input.trim()) onInputChange(s.sampleJson);
                  setRightInput(s.sampleDiffRight);
                  setDiffRefusal(null);
                }}
              >
                {s.diffLoadSample}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<ArrowLeftRight aria-hidden="true" />}
                disabled={!input && !rightInput}
                onClick={() => {
                  const prevLeft = input;
                  onInputChange(rightInput);
                  setRightInput(prevLeft);
                  setDiffRefusal(null);
                }}
              >
                {s.diffSwap}
              </Button>
            </div>
          </Card>

          <Pane title={s.diffSecondTitle} flush>
            <div className="border-b border-line p-3">
              <Dropzone
                compact
                paste={false}
                accept={runtime?.files?.accept}
                multiple={false}
                title={s.dropTitle}
                hint={s.dropHint}
                onFiles={(files) => void takeRightFile(files)}
              />
            </div>
            <TextArea
              label={s.diffSecondLabel}
              hideLabel
              bare
              mono
              value={rightInput}
              onChange={takeRightText}
              placeholder={s.diffSecondPlaceholder}
              className="h-52 lg:h-64"
            />
          </Pane>

          {diffRefusal ? <ErrorNotice error={diffRefusal} /> : null}

          {diffPending ? (
            <ProgressBar value={null} label={s.diffTitle} />
          ) : diffOutcome && !diffOutcome.ok ? (
            <ErrorNotice error={diffOutcome.error} />
          ) : diffOutcome?.ok && diffOutcome.value ? (
            !diffOutcome.value.ok ? (
              <ErrorNotice
                error={
                  new ToolError(diffOutcome.value.message, { detail: diffOutcome.value.detail })
                }
              />
            ) : (
              <div className="flex flex-col gap-4">
                <Pane title={s.diffTitle}>
                  <Readout data={diffOutcome.value.readout} />
                </Pane>
                {diffOutcome.value.patchText ? (
                  <LazyResultBar
                    status="done"
                    label={s.resultLabel}
                    headline={s.diffHeadline(diffOutcome.value.changes)}
                    text={{
                      value: diffOutcome.value.patchText,
                      filename: diffMode === 'unified' ? 'json-diff.patch' : 'json-diff.txt',
                      mime: 'text/plain',
                    }}
                    next={runtime?.next}
                  />
                ) : null}
              </div>
            )
          ) : null}
        </div>
      ) : null}

      {values.tab === 'convert' ? (
        <div className="flex flex-col gap-4">
          <Card className="flex flex-wrap items-end gap-4 py-3">
            <Segmented
              label={s.convertTo}
              value={values.target}
              options={fields.target.options}
              onChange={(next) => onOptionChange('target', next)}
            />
            {values.target === 'sql' ? (
              <>
                <Select
                  label={s.sqlDialect}
                  value={values.sqlDialect}
                  options={fields.sqlDialect.options}
                  onChange={(next) => onOptionChange('sqlDialect', next)}
                />
                <TextInput
                  label={s.sqlTable}
                  mono
                  value={values.sqlTable}
                  onChange={(next) => onOptionChange('sqlTable', next)}
                />
              </>
            ) : null}
            {values.target === 'ts' ? (
              <TextInput
                label={s.tsRootName}
                mono
                value={values.tsRootName}
                onChange={(next) => onOptionChange('tsRootName', next)}
              />
            ) : null}
          </Card>

          {!input.trim() ? (
            <EmptyState title={s.emptyTitle}>{s.emptyDescription}</EmptyState>
          ) : convertPending ? (
            <ProgressBar value={null} label={s.convertTitle} />
          ) : convertOutcome && !convertOutcome.ok ? (
            <ErrorNotice error={convertOutcome.error} />
          ) : convertOutcome?.ok && convertOutcome.value ? (
            <div className="flex flex-col gap-4">
              {convertOutcome.value.warnings.map((w) => (
                <Notice key={w} tone="warn">
                  {w}
                </Notice>
              ))}
              <Pane
                title={s.convertTitle}
                flush
                actions={<CopyButton text={convertOutcome.value.output} />}
              >
                <TextArea
                  label={s.convertTitle}
                  hideLabel
                  bare
                  mono
                  readOnly
                  value={convertOutcome.value.output}
                  onChange={() => {}}
                  className="h-64 lg:h-80"
                />
              </Pane>
              <LazyResultBar
                status="done"
                label={s.resultLabel}
                headline={convertOutcome.value.headline}
                text={{
                  value: convertOutcome.value.output,
                  filename: convertOutcome.value.filename,
                  mime: convertOutcome.value.mime,
                }}
                next={runtime?.next}
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
