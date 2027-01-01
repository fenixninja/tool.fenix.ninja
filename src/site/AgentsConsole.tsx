'use client';

import { useEffect, useRef, useState } from 'react';
import { code } from '@/lib/strings';
import { s } from '@/strings/site/agents';
import { useObjectUrl } from '@/ui';
import { give } from './file-inbox';
import { Link } from './Link';

type ProviderId =
  'deterministic' | 'openai' | 'gemini' | 'anthropic' | 'ollama' | 'openai-compatible';

type ProviderPreset = {
  id: ProviderId;
  label: string;
  baseUrl: string;
  model: string;
  requiresKey: boolean;
  note: string;
};

type ProviderConfigView = {
  provider: ProviderId;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKey: string;
};

type TraceEntry = {
  id: string;
  timestamp: string;
  method: string;
  target: string;
  status: string;
  durationMs: number;
  payload: unknown;
};

type ValidationReport = {
  url: string;
  passed: number;
  total: number;
  valid: boolean;
  checks: { id: string; label: string; ok: boolean; detail?: string }[];
};

type ExecutionOutputFile = {
  name: string;
  mimeType: string;
  size: number;
  base64: string;
};

type ToolExecutionResult = {
  ok: true;
  tier: 'isomorphic' | 'worker-wasm';
  data: unknown;
  outputs?: ExecutionOutputFile[];
  textSummary?: string;
};

type WorkflowMatch = {
  id: string;
  title: string;
  description: string;
  url: string;
  score: number;
};

type WorkflowResult = {
  ok: boolean;
  query: string;
  provider: string;
  model: string;
  usedByok: boolean;
  byokError?: string;
  tokenUsage?: { inputTokens: number; outputTokens: number; totalTokens: number } | null;
  durationMs: number;
  matches: WorkflowMatch[];
  primary: WorkflowMatch | null;
  execution?: ToolExecutionResult | null;
  executionNote?: string;
  summary: string;
  privacy: { slyDataPolicy: string; redactedKeys: string[] };
};

type RuntimeHandle = {
  discover: (url?: string) => Promise<unknown>;
  validateManifest: (url?: string) => Promise<ValidationReport>;
  listAgents: () => Promise<unknown[]>;
  setToolExecutor: (
    fn: (
      toolId: string,
      input: { text?: string; rawFiles?: File[]; options?: Record<string, unknown> },
    ) => Promise<ToolExecutionResult>,
  ) => void;
  executeTool: (
    toolId: string,
    input?: { text?: string; rawFiles?: File[]; options?: Record<string, unknown> },
  ) => Promise<ToolExecutionResult>;
  runWorkflow: (
    query: string,
    options?: { text?: string; files?: File[]; slyData?: Record<string, string> },
  ) => Promise<WorkflowResult>;
  getTrace: () => TraceEntry[];
  clearTrace: () => void;
  getProviderConfig: (includeSecret?: boolean) => ProviderConfigView;
  setProviderConfig: (cfg: Partial<ProviderConfigView>) => ProviderConfigView;
  clearProviderConfig: () => ProviderConfigView;
  subscribe: (fn: () => void) => () => void;
};

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachedFilePreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const isImage = file.type.startsWith('image/');
  const isAudio = file.type.startsWith('audio/');
  const isVideo = file.type.startsWith('video/');
  const previewUrl = useObjectUrl(isImage || isAudio || isVideo ? file : null);

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2 text-xs text-ink">
      <div className="flex items-center gap-2.5">
        {isImage && previewUrl ? (
          <img
            src={previewUrl}
            alt={file.name}
            className="size-10 shrink-0 rounded border border-line object-cover"
          />
        ) : (
          <span className="flex size-10 shrink-0 items-center justify-center rounded border border-line bg-sunken font-mono text-[10px] font-semibold text-ink-soft uppercase">
            {(file.name.split('.').pop() || 'FILE').slice(0, 4)}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono font-medium text-ink">{file.name}</div>
          <div className="truncate text-[11px] text-ink-soft">
            {formatFileSize(file.size)} · {file.type || code`application/octet-stream`}
          </div>
        </div>
        <button
          type="button"
          aria-label={`${s.removeFile} ${file.name}`}
          onClick={onRemove}
          className="shrink-0 rounded px-1.5 py-0.5 text-ink-soft hover:bg-sunken hover:text-ink"
        >
          ×
        </button>
      </div>
      {isAudio && previewUrl ? <audio controls src={previewUrl} className="h-8 w-full" /> : null}
      {isVideo && previewUrl ? (
        <video controls src={previewUrl} className="max-h-32 w-full rounded bg-black" />
      ) : null}
    </li>
  );
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType || 'application/octet-stream' }));
}

function base64ToUtf8(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

type RuntimeModule = {
  PROVIDER_PRESETS: Record<ProviderId, ProviderPreset>;
  attachOpenAgenticWebBridge: () => RuntimeHandle;
};

const PRESETS: { id: string; label: string; query: string }[] = [
  {
    id: 'pdf',
    label: s.presetPdf,
    query: s.presetPdfQuery,
  },
  {
    id: 'json',
    label: s.presetJson,
    query: s.presetJsonQuery,
  },
  {
    id: 'image',
    label: s.presetImage,
    query: s.presetImageQuery,
  },
  {
    id: 'security',
    label: s.presetSecurity,
    query: s.presetSecurityQuery,
  },
];

const DISCOVERY_ENDPOINTS = [
  '/agent-network.json',
  '/.well-known/agent-network.json',
  '/agent-manifest.json',
  '/.well-known/agent.json',
  '/.well-known/mcp.json',
  '/openapi.json',
  '/llms.txt',
  '/tools.json',
];

export function AgentsConsole() {
  const [runtime, setRuntime] = useState<RuntimeHandle | null>(null);
  const [presets, setPresets] = useState<Record<ProviderId, ProviderPreset> | null>(null);
  const [provider, setProvider] = useState<ProviderId>('deterministic');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('deterministic-local-v1');
  const [apiKey, setApiKey] = useState('');
  const [activeConfig, setActiveConfig] = useState<ProviderConfigView | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState('');

  const [query, setQuery] = useState(PRESETS[0]?.query ?? s.presetPdfQuery);
  const [inputText, setInputText] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [attachSlyData, setAttachSlyData] = useState(true);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<WorkflowResult | null>(null);
  const [manualExec, setManualExec] = useState<{
    toolTitle: string;
    execution?: ToolExecutionResult;
    note?: string;
  } | null>(null);
  const [error, setError] = useState('');

  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'trace' | 'validator' | 'privacy' | 'external'>(
    'trace',
  );
  const [traces, setTraces] = useState<TraceEntry[]>([]);
  const [manifestUrl, setManifestUrl] = useState('/agent-network.json');
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [selfTestMsg, setSelfTestMsg] = useState('');

  useEffect(() => {
    let mounted = true;
    const runtimeUrl = '/runtime/agent-runtime.js?v=5';
    void (import(/* webpackIgnore: true */ runtimeUrl) as Promise<RuntimeModule>).then((mod) => {
      if (!mounted) return;
      const rt = mod.attachOpenAgenticWebBridge();
      if (typeof rt.setToolExecutor === 'function') {
        rt.setToolExecutor(async (toolId, input) => {
          const { dispatchTool } = await import('@/oaw/dispatchers');
          const rawFiles = Array.isArray(input.rawFiles) ? input.rawFiles : [];
          const encodedFiles = await Promise.all(
            rawFiles.map(async (f) => ({
              name: f.name,
              mimeType: f.type || 'application/octet-stream',
              base64: await fileToBase64(f),
            })),
          );
          return dispatchTool(toolId, {
            text: input.text,
            file: encodedFiles[0],
            files: encodedFiles.length > 0 ? encodedFiles : undefined,
            options: input.options,
          });
        });
      }
      setPresets(mod.PROVIDER_PRESETS);
      setRuntime(rt);
      const cfg = rt.getProviderConfig(true);
      setProvider(cfg.provider);
      setBaseUrl(cfg.baseUrl);
      setModel(cfg.model);
      setApiKey(cfg.apiKey);
      setActiveConfig(rt.getProviderConfig(false));
      setTraces(rt.getTrace());
      void rt.discover('/agent-network.json').catch(() => undefined);
      return rt.subscribe(() => {
        setTraces(rt.getTrace());
        setActiveConfig(rt.getProviderConfig(false));
      });
    });
    return () => {
      mounted = false;
    };
  }, []);

  function handleProviderChange(nextId: ProviderId) {
    setProvider(nextId);
    setSettingsMsg('');
    if (presets && presets[nextId]) {
      setBaseUrl(presets[nextId].baseUrl);
      setModel(presets[nextId].model);
    }
  }

  function handleSaveConfig() {
    if (!runtime) return;
    const saved = runtime.setProviderConfig({ provider, baseUrl, model, apiKey });
    setActiveConfig(saved);
    setSettingsMsg(s.savedStatus);
  }

  function handleUseLocal() {
    if (!runtime) return;
    const saved = runtime.clearProviderConfig();
    setProvider('deterministic');
    setBaseUrl('');
    setModel('deterministic-local-v1');
    setApiKey('');
    setActiveConfig(saved);
    setSettingsMsg(s.localRestoredStatus);
  }

  async function handleRunMesh() {
    if (!runtime || !query.trim()) return;
    setRunning(true);
    setError('');
    setManualExec(null);
    try {
      const res = await runtime.runWorkflow(query.trim(), {
        text: inputText || undefined,
        files: attachedFiles,
        slyData: attachSlyData
          ? { visitorEmail: 'demo@example.invalid', sessionToken: 'sec_demo' }
          : {},
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  async function handleRunSingleTool(m: WorkflowMatch) {
    if (!runtime) return;
    setManualExec(null);
    try {
      const exec = await runtime.executeTool(m.id, {
        text: inputText.trim() ? inputText : attachedFiles.length === 0 ? query : undefined,
        rawFiles: attachedFiles,
      });
      setManualExec({ toolTitle: m.title, execution: exec });
    } catch (err) {
      setManualExec({
        toolTitle: m.title,
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleAddFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setAttachedFiles((prev) => [...prev, ...incoming]);
  }

  async function handleValidate(targetUrl = manifestUrl) {
    if (!runtime) return;
    try {
      const report = await runtime.validateManifest(targetUrl);
      setValidation(report);
    } catch (err) {
      setValidation({
        url: targetUrl,
        passed: 0,
        total: 11,
        valid: false,
        checks: [
          {
            id: 'fetch',
            label: s.fetchManifestLabel,
            ok: false,
            detail: err instanceof Error ? err.message : String(err),
          },
        ],
      });
    }
  }

  async function handleSelfTest() {
    const bridge = (
      window as unknown as {
        OpenAgenticWeb?: { listAgents: () => Promise<unknown[]> };
      }
    ).OpenAgenticWeb;
    if (!bridge) return;
    const agents = await bridge.listAgents();
    setSelfTestMsg(s.selfTestOk(agents.length));
  }

  const agentCards = [
    {
      id: 'coordinator',
      title: s.roleCoordinator,
      badge: 'FRONT AGENT',
      desc: s.roleCoordinatorDesc,
      status: running ? s.statusRouting : result ? s.statusValidated : s.statusIdle,
    },
    {
      id: 'researcher',
      title: s.roleResearcher,
      badge: 'SPECIALIST',
      desc: s.roleResearcherDesc,
      status: running
        ? s.statusSearching
        : result
          ? s.statusMatched(result.matches.length)
          : s.statusIdle,
    },
    {
      id: 'verifier',
      title: s.roleVerifier,
      badge: 'VERIFIER',
      desc: s.roleVerifierDesc,
      status: running ? s.statusChecking : result ? s.statusZeroLeak : s.statusIdle,
    },
    {
      id: 'synthesizer',
      title: s.roleSynthesizer,
      badge: 'SYNTHESIZER',
      desc: s.roleSynthesizerDesc,
      status: running
        ? s.statusSynthesizing
        : result
          ? result.usedByok
            ? s.statusByok
            : s.statusLocal
          : s.statusIdle,
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <span className="font-semibold text-ink">{s.activeEngineLabel}:</span>
          <code className="rounded bg-sunken px-2 py-0.5 font-mono text-ink">
            {activeConfig?.model || code`deterministic-local-v1`}
          </code>
          <span>({activeConfig?.provider || code`deterministic`})</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            aria-expanded={settingsOpen}
            className="h-9 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
          >
            {s.modelSettingsButton}
          </button>
          <button
            type="button"
            onClick={() => {
              setInspectorOpen(true);
              if (!validation) void handleValidate('/agent-network.json');
            }}
            className="h-9 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
          >
            {s.inspectorButton} ({traces.length})
          </button>
        </div>
      </div>

      {/* Collapsible Model Settings (BYOK) */}
      {settingsOpen ? (
        <section
          aria-label={s.modelSettingsButton}
          className="rounded-xl border border-line bg-surface p-5"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">{s.modelSettingsButton}</h2>
            <p className="text-xs text-ink-soft">{s.byokPrivacyNotice}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-medium text-ink">{s.providerLabel}</span>
              <select
                id="oaw-provider"
                name="oaw-provider"
                value={provider}
                onChange={(e) => handleProviderChange(e.target.value as ProviderId)}
                className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              >
                {presets
                  ? Object.values(presets).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))
                  : null}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 text-xs">
              <span className="font-medium text-ink">{s.modelNameLabel}</span>
              <input
                id="oaw-model"
                name="oaw-model"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              />
            </label>

            {provider !== 'deterministic' ? (
              <>
                <label className="flex flex-col gap-1.5 text-xs">
                  <span className="font-medium text-ink">{s.endpointUrlLabel}</span>
                  <input
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="h-9 rounded-lg border border-line-strong bg-canvas px-3 font-mono text-xs text-ink"
                  />
                </label>

                <label className="flex flex-col gap-1.5 text-xs">
                  <span className="font-medium text-ink">{s.apiKeyLabel}</span>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={s.apiKeyPlaceholder}
                    className="h-9 rounded-lg border border-line-strong bg-canvas px-3 font-mono text-xs text-ink"
                  />
                </label>
              </>
            ) : null}
          </div>

          {presets?.[provider]?.note ? (
            <p className="mt-3 text-xs text-ink-soft">{presets[provider].note}</p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleUseLocal}
              className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-xs font-medium text-ink hover:bg-sunken"
            >
              {s.useLocalEngine}
            </button>
            <button
              type="button"
              onClick={handleSaveConfig}
              className="h-9 rounded-lg bg-accent px-4 text-xs font-semibold text-white hover:opacity-90"
            >
              {s.saveConfiguration}
            </button>
            {settingsMsg ? <span className="text-xs text-ink-soft">{settingsMsg}</span> : null}
          </div>
        </section>
      ) : null}

      {/* Section 1: Task Input */}
      <section className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-ink">{s.step1Title}</h2>
        <div className="mt-3 flex flex-wrap gap-2" aria-label={s.presetsLabel}>
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setQuery(preset.query)}
              className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <label className="mt-4 flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink">{s.taskLabel}</span>
          <textarea
            id="oaw-task-query"
            name="oaw-task-query"
            rows={3}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={s.taskPlaceholder}
            className="w-full rounded-lg border border-line-strong bg-canvas p-3 text-sm text-ink"
          />
        </label>

        <label className="mt-3 flex flex-col gap-1.5">
          <span className="text-xs font-medium text-ink">{s.inputTextLabel}</span>
          <textarea
            id="oaw-input-text"
            name="oaw-input-text"
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={s.inputTextPlaceholder}
            className="w-full rounded-lg border border-line-strong bg-canvas p-2.5 font-mono text-xs text-ink"
          />
        </label>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleAddFiles(e.dataTransfer.files);
          }}
          className="mt-3 rounded-lg border border-dashed border-line-strong bg-canvas p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-medium text-ink">{s.attachFilesLabel}</span>
              <p className="text-[11px] text-ink-soft">
                {attachedFiles.length > 0
                  ? s.attachedCount(attachedFiles.length)
                  : s.attachFilesDropHint}
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                handleAddFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="flex items-center gap-2">
              {attachedFiles.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setAttachedFiles([])}
                  className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink-soft hover:text-ink"
                >
                  {s.clearFiles}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-8 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
              >
                {s.attachFilesButton}
              </button>
            </div>
          </div>
          {attachedFiles.length > 0 ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {attachedFiles.map((f, idx) => (
                <AttachedFilePreview
                  key={`${f.name}-${f.size}-${idx}`}
                  file={f}
                  onRemove={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                />
              ))}
            </ul>
          ) : null}
        </div>

        <label className="mt-3 flex items-center gap-2 text-xs text-ink-soft">
          <input
            type="checkbox"
            checked={attachSlyData}
            onChange={(e) => setAttachSlyData(e.target.checked)}
          />
          <span>{s.privacyToggleLabel}</span>
        </label>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <code className="text-[11px] text-ink-soft">{s.runtimeLine}</code>
          <button
            type="button"
            disabled={running || !runtime}
            onClick={() => void handleRunMesh()}
            className="h-10 rounded-lg bg-accent px-5 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {running ? s.runningButton : s.runButton}
          </button>
        </div>

        {error ? <p className="mt-3 text-xs text-danger">{error}</p> : null}
      </section>

      {/* Section 2: 4-Agent Mesh */}
      <section className="rounded-xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-ink">{s.meshHeading}</h2>
          <div className="flex flex-wrap items-center gap-3 text-xs text-ink-soft">
            {result ? (
              <span className="font-mono text-[11px]">
                {result.tokenUsage
                  ? s.tokensLabel(
                      result.tokenUsage.inputTokens,
                      result.tokenUsage.outputTokens,
                      result.tokenUsage.totalTokens,
                    )
                  : s.tokensDeterministic}
              </span>
            ) : null}
            <span>{result ? s.meshDone(result.durationMs) : s.meshReady}</span>
          </div>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {agentCards.map((card) => (
            <div
              key={card.id}
              className="flex flex-col justify-between rounded-lg border border-line bg-canvas p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-semibold text-ink-soft uppercase">
                    {card.badge}
                  </span>
                  <span className="rounded bg-sunken px-1.5 py-0.5 font-mono text-[10px] text-ink">
                    {card.status}
                  </span>
                </div>
                <h3 className="mt-1.5 text-sm font-semibold text-ink">{card.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">{card.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Results */}
      {result ? (
        <section className="rounded-xl border border-line bg-surface p-5">
          <h2 className="text-base font-semibold text-ink">{s.resultHeading}</h2>
          {result.byokError ? (
            <p className="border-warn-line mt-2 rounded-lg border bg-warn-soft px-3 py-2 text-xs text-ink">
              {s.byokFallbackWarning(result.byokError)}
            </p>
          ) : null}
          <p className="mt-2 text-sm leading-relaxed text-ink">
            {manualExec?.execution
              ? `${manualExec.toolTitle}${manualExec.execution.textSummary ? ` — ${manualExec.execution.textSummary}` : ''}`
              : result.summary}
          </p>
          {(manualExec?.execution || result.execution) &&
            (() => {
              const exec = manualExec?.execution ?? result.execution;
              if (!exec) return null;
              return (
                <div className="mt-4 rounded-lg border border-line bg-canvas p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-ink uppercase">
                      {s.executionHeading}
                      {manualExec?.toolTitle ? ` · ${manualExec.toolTitle}` : ''}
                    </h3>
                    <span className="font-mono text-[11px] text-ink-soft">{exec.tier}</span>
                  </div>
                  {exec.textSummary ? (
                    <p className="mt-2 text-xs text-ink">{exec.textSummary}</p>
                  ) : null}
                  {exec.data !== undefined ? (
                    <pre className="mt-2 max-h-48 overflow-auto rounded border border-line bg-surface p-2.5 font-mono text-[11px] text-ink">
                      {typeof exec.data === 'string'
                        ? exec.data
                        : JSON.stringify(exec.data, null, 2)}
                    </pre>
                  ) : null}
                  {exec.outputs && exec.outputs.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-3">
                      {exec.outputs.map((out, i) => {
                        const href = base64ToBlobUrl(out.base64, out.mimeType);
                        return (
                          <div
                            key={`${out.name}-${i}`}
                            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5"
                          >
                            {out.mimeType.startsWith('image/') ? (
                              <img
                                src={href}
                                alt={out.name}
                                className="max-h-36 rounded object-contain"
                              />
                            ) : out.mimeType.startsWith('audio/') ? (
                              <audio controls src={href} className="h-9 w-64" />
                            ) : out.mimeType.startsWith('video/') ? (
                              <video
                                controls
                                src={href}
                                className="max-h-48 max-w-xs rounded bg-black"
                              />
                            ) : out.mimeType === 'application/pdf' || /\.pdf$/i.test(out.name) ? (
                              <iframe
                                src={href}
                                title={out.name}
                                className="h-64 w-72 rounded border border-line bg-white"
                              />
                            ) : out.mimeType.startsWith('text/') ||
                              out.mimeType === 'application/x-subrip' ||
                              out.mimeType === 'application/json' ||
                              /\.(txt|srt|vtt|json|csv|md)$/i.test(out.name) ? (
                              <pre className="max-h-48 max-w-md overflow-auto rounded border border-line bg-canvas p-2.5 font-sans text-xs leading-relaxed whitespace-pre-wrap text-ink">
                                {base64ToUtf8(out.base64)}
                              </pre>
                            ) : null}
                            <a
                              href={href}
                              download={out.name}
                              className="text-xs font-medium text-accent-text underline underline-offset-2"
                            >
                              {s.downloadOutput}: {out.name}
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })()}
          {(() => {
            const note =
              manualExec?.note ?? (!manualExec?.execution ? result.executionNote : undefined);
            return note ? <p className="mt-2 text-xs text-ink-soft">{note}</p> : null;
          })()}
          {result.matches.length > 0 ? (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {result.matches.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-canvas p-3"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-ink">{m.title}</div>
                    <div className="truncate text-xs text-ink-soft">{m.description}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleRunSingleTool(m)}
                      className="rounded-lg border border-line-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
                    >
                      {s.runToolNow}
                    </button>
                    <Link
                      href={m.url}
                      onClick={() => {
                        if (attachedFiles.length > 0) {
                          give({ files: attachedFiles, source: 'drop' });
                        }
                      }}
                      className="rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:border-accent-line hover:bg-accent-soft"
                    >
                      {attachedFiles.length > 0 ? s.openWithFiles : s.openTool}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Section 4: How This Agent Works */}
      <section className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-semibold text-ink">{s.aboutHeading}</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-line bg-canvas p-4">
            <h3 className="text-sm font-semibold text-ink">{s.aboutMeshTitle}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{s.aboutMeshBody}</p>
          </div>
          <div className="rounded-lg border border-line bg-canvas p-4">
            <h3 className="text-sm font-semibold text-ink">{s.aboutFunctionsTitle}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{s.aboutFunctionsBody}</p>
          </div>
          <div className="rounded-lg border border-line bg-canvas p-4">
            <h3 className="text-sm font-semibold text-ink">{s.aboutWebMcpTitle}</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{s.aboutWebMcpBody}</p>
          </div>
        </div>
      </section>

      {/* Inspector Modal */}
      {inspectorOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={s.inspectorTitle}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h2 className="text-sm font-semibold text-ink">{s.inspectorTitle}</h2>
              <button
                type="button"
                onClick={() => setInspectorOpen(false)}
                className="rounded-lg border border-line px-2.5 py-1 text-xs text-ink-soft hover:text-ink"
              >
                {s.closeInspector}
              </button>
            </div>

            <div className="flex flex-wrap gap-1 border-b border-line bg-sunken px-5 py-2">
              {(
                [
                  ['trace', s.tabTrace],
                  ['validator', s.tabValidator],
                  ['privacy', s.tabPrivacy],
                  ['external', s.tabExternal],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setActiveTab(tabId)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    activeTab === tabId ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 text-xs">
              {activeTab === 'trace' ? (
                <div className="flex flex-col gap-3">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => runtime?.clearTrace()}
                      className="rounded border border-line px-2.5 py-1 text-xs text-ink-soft hover:text-ink"
                    >
                      {s.clearTrace}
                    </button>
                  </div>
                  {traces.length === 0 ? (
                    <p className="text-ink-soft">{s.noTraces}</p>
                  ) : (
                    traces.map((tr) => (
                      <div key={tr.id} className="rounded-lg border border-line bg-canvas p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                          <span className="font-semibold text-ink">
                            {tr.id} · {tr.method} → {tr.target}
                          </span>
                          <span className="text-ink-soft">
                            {s.traceTiming(tr.status, tr.durationMs)}
                          </span>
                        </div>
                        <pre className="mt-2 overflow-x-auto text-[11px] text-ink-soft">
                          {JSON.stringify(tr.payload, null, 2)}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {activeTab === 'validator' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-1 flex-col gap-1">
                      <span className="font-medium text-ink">{s.manifestUrlLabel}</span>
                      <input
                        type="text"
                        value={manifestUrl}
                        onChange={(e) => setManifestUrl(e.target.value)}
                        className="h-9 rounded-lg border border-line-strong bg-canvas px-3 font-mono text-xs text-ink"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleValidate(manifestUrl)}
                      className="h-9 rounded-lg bg-accent px-4 font-semibold text-white"
                    >
                      {s.validateButton}
                    </button>
                  </div>
                  {validation ? (
                    <div className="flex flex-col gap-2">
                      <div className="font-semibold text-ink">
                        {s.checksPassed(validation.passed, validation.total)}
                      </div>
                      {validation.checks.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between rounded border border-line bg-canvas px-3 py-2"
                        >
                          <span className="text-ink">{c.label}</span>
                          <span className="font-mono text-ink-soft">{c.ok ? 'PASS' : 'FAIL'}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === 'privacy' ? (
                <div className="flex flex-col gap-3">
                  <div className="rounded-lg border border-line bg-canvas p-3">
                    <div className="font-semibold text-ink">{s.slyDataHeading}</div>
                    <p className="mt-1 text-ink-soft">
                      {s.redactedKeysLabel(
                        result?.privacy.redactedKeys.join(', ') || s.noRedactedKeys,
                      )}
                    </p>
                  </div>
                  <div className="rounded-lg border border-line bg-canvas p-3">
                    <div className="font-semibold text-ink">{s.byokCustodyHeading}</div>
                    <p className="mt-1 text-ink-soft">
                      {s.byokCustodySummary(
                        activeConfig?.provider || code`deterministic`,
                        activeConfig?.model || code`deterministic-local-v1`,
                        activeConfig?.hasApiKey ? activeConfig.apiKey : s.noKeyLocal,
                      )}
                    </p>
                  </div>
                </div>
              ) : null}

              {activeTab === 'external' ? (
                <div className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleSelfTest()}
                      className="h-9 rounded-lg border border-line-strong bg-canvas px-3 font-medium text-ink hover:bg-sunken"
                    >
                      {s.selfTestButton}
                    </button>
                    {selfTestMsg ? <span className="text-ink-soft">{selfTestMsg}</span> : null}
                  </div>
                  <div>
                    <div className="mb-2 font-semibold text-ink">{s.endpointsHeading}</div>
                    <ul className="grid gap-1.5 sm:grid-cols-2">
                      {DISCOVERY_ENDPOINTS.map((ep) => (
                        <li key={ep}>
                          <a
                            href={ep}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono text-accent-text underline underline-offset-2"
                          >
                            {ep}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
