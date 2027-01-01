import { ToolError, throwIfAborted } from '@/lib/errors';
import { isVisible, startingValues, type Fields, type FieldValues } from '@/lib/fields';
import { mimeFromName, type OutputFile } from '@/lib/files-basic';
import { admitFiles, fileLimitError, resolveLimits, textLimitError } from '@/lib/limits';
import type { Readout, Tone } from '@/lib/readout';
import { calculationSummary, inputLines, readoutText } from '@/lib/summary';
import type { ResolvedTool } from '@/lib/tool';
import { tierOf } from '@/oaw/tiers';
import type {
  DispatcherContext,
  RemoteFileInput,
  RemoteFileOutput,
  RemoteToolInput,
  RemoteToolResult,
  ToolDispatcher,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resultTier(tool: ResolvedTool): 'isomorphic' | 'worker-wasm' {
  return tierOf(tool) === 'worker-wasm' ? 'worker-wasm' : 'isomorphic';
}

export function resolveOptions<F extends Fields>(
  fields: F,
  tool: ResolvedTool,
  rawOptions?: Record<string, unknown>,
): FieldValues<F> {
  const base = startingValues(fields, tool.preset?.values);
  const merged = startingValues(fields, {
    ...tool.preset?.values,
    ...(isRecord(rawOptions) ? rawOptions : undefined),
  });
  const record = merged as Record<string, unknown>;
  const baseRecord = base as Record<string, unknown>;

  for (const [key, definition] of Object.entries(fields)) {
    if (!isVisible(definition, merged)) {
      record[key] = baseRecord[key];
    }
  }
  return merged;
}

export function decodeRemoteFile(input: RemoteFileInput): File {
  if (!input || typeof input.name !== 'string' || typeof input.base64 !== 'string') {
    throw new ToolError('Invalid file payload: expected { name, base64 }.');
  }
  const raw = input.base64.trim();
  const comma = raw.startsWith('data:') ? raw.indexOf(',') : -1;
  const base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
  const buffer = Buffer.from(base64, 'base64');
  const mimeType = input.mimeType || mimeFromName(input.name);
  return new File([buffer], input.name, { type: mimeType });
}

export function extractRemoteFiles(input: RemoteToolInput): File[] {
  const list: RemoteFileInput[] = [];
  if (Array.isArray(input.files)) {
    for (const item of input.files) {
      if (isRecord(item) && typeof item.name === 'string' && typeof item.base64 === 'string') {
        list.push(item as RemoteFileInput);
      }
    }
  } else if (
    isRecord(input.file) &&
    typeof input.file.name === 'string' &&
    typeof input.file.base64 === 'string'
  ) {
    list.push(input.file as RemoteFileInput);
  }
  return list.map(decodeRemoteFile);
}

export async function encodeRemoteFile(file: OutputFile): Promise<RemoteFileOutput> {
  const bytes = Buffer.from(await file.blob.arrayBuffer());
  const mimeType = file.blob.type || mimeFromName(file.name);
  return {
    name: file.name,
    mimeType,
    size: bytes.byteLength,
    base64: bytes.toString('base64'),
  };
}

export function adaptCalculator<F extends Fields>(
  compute: (values: FieldValues<F>) => Readout | Promise<Readout>,
): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const typedFields = fields as F;
    const values = resolveOptions(typedFields, tool, input.options);
    const readout = await compute(values);
    throwIfAborted(signal);
    const summary = calculationSummary({
      title: tool.title,
      inputs: inputLines(typedFields, values),
      readout,
    });
    return {
      ok: true,
      tier: resultTier(tool),
      data: { readout, summary },
      textSummary: summary,
    };
  };
}

export type TextTransformResult =
  string | { output: string; notice?: { tone: Tone; text: string } };

export function adaptTextTransform<F extends Fields>(
  transform: (
    text: string,
    values: FieldValues<F>,
    signal: AbortSignal,
  ) => TextTransformResult | Promise<TextTransformResult>,
  config: { runOnEmpty?: boolean } = {},
): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const text = typeof input.text === 'string' ? input.text : '';
    if (typeof input.text !== 'string' && !config.runOnEmpty) {
      throw new ToolError('Missing required "text" input.');
    }
    if (!text && !config.runOnEmpty) {
      throw new ToolError('Text input cannot be empty.');
    }
    const limits = resolveLimits(tool.limits, tool.accepts);
    const limitErr = textLimitError(text, limits);
    if (limitErr) throw limitErr;

    const values = resolveOptions(fields as F, tool, input.options);
    const raw = await transform(text, values, signal);
    throwIfAborted(signal);

    const output = typeof raw === 'string' ? raw : raw.output;
    const notice = typeof raw === 'string' ? undefined : raw.notice;
    return {
      ok: true,
      tier: resultTier(tool),
      data: notice ? { output, notice } : { output },
      textSummary: output,
    };
  };
}

export type InspectorSubject = { text: string; file: File | null };
export type InspectorContext = {
  signal: AbortSignal;
  progress: (fraction: number | null, label?: string) => void;
};

export function adaptInspector<F extends Fields>(
  inspect: (
    subject: InspectorSubject,
    values: FieldValues<F>,
    context: InspectorContext,
  ) => Readout | Promise<Readout>,
  config: { source?: 'text' | 'file' | 'both' } = {},
): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const limits = resolveLimits(tool.limits, tool.accepts);
    const values = resolveOptions(fields as F, tool, input.options);
    const source = config.source ?? ((tool.accepts?.kinds.length ?? 0) > 0 ? 'both' : 'text');
    const files = extractRemoteFiles(input);
    const file = files[0] ?? null;
    const context: InspectorContext = { signal, progress: () => {} };

    let readout: Readout;
    if (source !== 'text' && file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      readout = await inspect({ text: '', file }, values, context);
    } else if (source !== 'file' && typeof input.text === 'string') {
      if (!input.text) throw new ToolError('Text input cannot be empty.');
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      readout = await inspect({ text: input.text, file: null }, values, context);
    } else {
      throw new ToolError(
        source === 'file' ? 'Missing required "file" input.' : 'Missing required input.',
      );
    }

    throwIfAborted(signal);
    const textSummary = readoutText(readout);
    return {
      ok: true,
      tier: resultTier(tool),
      data: { readout },
      textSummary,
    };
  };
}

export function adaptGenerator<F extends Fields>(
  generate: (values: FieldValues<F>, index: number) => string | Promise<string>,
  config: { bulk?: { default?: number; max?: number } | false } = {},
): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const values = resolveOptions(fields as F, tool, input.options);
    const bulk = config.bulk;
    const maxCount = bulk === false ? 1 : (bulk?.max ?? 500);
    const defaultCount = bulk === false ? 1 : (bulk?.default ?? 1);
    const rawCount = typeof input.count === 'number' ? input.count : defaultCount;
    const amount = Math.min(maxCount, Math.max(1, Math.floor(rawCount) || 1));

    const results: string[] = [];
    for (let index = 0; index < amount; index += 1) {
      throwIfAborted(signal);
      results.push(await generate(values, index));
    }
    throwIfAborted(signal);

    const joined = results.join('\n');
    return {
      ok: true,
      tier: resultTier(tool),
      data: { results, joined },
      textSummary: joined,
    };
  };
}

export type VisualSnippet = { label: string; text: string; filename?: string };
export type VisualExportItem = {
  label: string;
  filename: string;
  mime?: string;
  build: () => Blob | string | Uint8Array | Promise<Blob | string | Uint8Array>;
};

export function adaptVisual<F extends Fields>(config: {
  code?: (values: FieldValues<F>) => VisualSnippet[];
  exports?: (values: FieldValues<F>) => VisualExportItem[];
  extra?: (values: FieldValues<F>) => unknown;
}): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const values = resolveOptions(fields as F, tool, input.options);
    const snippets = config.code ? config.code(values) : [];
    const exportDefs = config.exports ? config.exports(values) : [];

    const outputs: RemoteFileOutput[] = [];
    const serializedExports: Array<Record<string, unknown>> = [];

    for (const item of exportDefs) {
      throwIfAborted(signal);
      const built = await item.build();
      if (typeof built === 'string') {
        const bytes = Buffer.from(built, 'utf8');
        const mimeType = item.mime ?? mimeFromName(item.filename);
        outputs.push({
          name: item.filename,
          mimeType,
          size: bytes.byteLength,
          base64: bytes.toString('base64'),
        });
        serializedExports.push({
          label: item.label,
          filename: item.filename,
          mimeType,
          size: bytes.byteLength,
          text: built,
        });
      } else if (built instanceof Uint8Array) {
        const bytes = Buffer.from(built);
        const mimeType = item.mime ?? mimeFromName(item.filename);
        outputs.push({
          name: item.filename,
          mimeType,
          size: bytes.byteLength,
          base64: bytes.toString('base64'),
        });
        serializedExports.push({
          label: item.label,
          filename: item.filename,
          mimeType,
          size: bytes.byteLength,
        });
      } else {
        const bytes = Buffer.from(await built.arrayBuffer());
        const mimeType = item.mime ?? (built.type || mimeFromName(item.filename));
        outputs.push({
          name: item.filename,
          mimeType,
          size: bytes.byteLength,
          base64: bytes.toString('base64'),
        });
        serializedExports.push({
          label: item.label,
          filename: item.filename,
          mimeType,
          size: bytes.byteLength,
        });
      }
    }

    throwIfAborted(signal);
    const extra = config.extra ? config.extra(values) : undefined;
    const textSummary =
      snippets[0]?.text ??
      (serializedExports.find((e) => typeof e.text === 'string')?.text as string | undefined);

    return {
      ok: true,
      tier: resultTier(tool),
      data: {
        snippets,
        exports: serializedExports,
        ...(extra !== undefined ? { extra } : {}),
      },
      ...(outputs.length > 0 ? { outputs } : {}),
      ...(textSummary !== undefined ? { textSummary } : {}),
    };
  };
}

export type FileJobContext = {
  signal: AbortSignal;
  progress: (fraction: number | null, label?: string) => void;
};

export function adaptFileConverter<F extends Fields>(
  config:
    | {
        mode?: 'each';
        convert: (
          file: File,
          values: FieldValues<F>,
          context: FileJobContext,
        ) => Promise<OutputFile | OutputFile[]> | OutputFile | OutputFile[];
      }
    | {
        mode: 'combine';
        minFiles?: number;
        combine: (
          files: File[],
          values: FieldValues<F>,
          context: FileJobContext,
        ) => Promise<OutputFile | OutputFile[]> | OutputFile | OutputFile[];
      },
): ToolDispatcher {
  return async (input, { tool, fields, signal }: DispatcherContext) => {
    throwIfAborted(signal);
    const files = extractRemoteFiles(input);
    if (files.length === 0) {
      throw new ToolError('Missing required "file" or "files" input.');
    }
    const minFiles =
      config.mode === 'combine' ? (config.minFiles ?? tool.accepts?.minFiles ?? 1) : 1;
    if (files.length < minFiles) {
      throw new ToolError(`At least ${minFiles} file(s) are required.`);
    }

    const limits = resolveLimits(tool.limits, tool.accepts);
    const admitted = admitFiles(files, limits);
    if (admitted.refused.length > 0) {
      throw new ToolError(admitted.refused[0] ?? 'Input file exceeded limits.');
    }
    if (admitted.accepted.length < minFiles) {
      throw new ToolError(`At least ${minFiles} valid file(s) are required.`);
    }

    const values = resolveOptions(fields as F, tool, input.options);
    const context: FileJobContext = { signal, progress: () => {} };
    const produced: OutputFile[] = [];

    if (config.mode === 'combine') {
      const result = await config.combine(admitted.accepted, values, context);
      produced.push(...(Array.isArray(result) ? result : [result]));
    } else {
      for (const file of admitted.accepted) {
        throwIfAborted(signal);
        const result = await config.convert(file, values, context);
        produced.push(...(Array.isArray(result) ? result : [result]));
      }
    }

    throwIfAborted(signal);
    const outputs = await Promise.all(produced.map(encodeRemoteFile));
    return {
      ok: true,
      tier: resultTier(tool),
      data: {
        fileCount: outputs.length,
        files: outputs.map((o) => ({ name: o.name, mimeType: o.mimeType, size: o.size })),
      },
      outputs,
      textSummary: `Produced ${outputs.length} file(s): ${outputs.map((o) => o.name).join(', ')}`,
    };
  };
}

export function adaptCustom(
  handler: (input: RemoteToolInput, context: DispatcherContext) => Promise<unknown> | unknown,
): ToolDispatcher {
  return async (input, context: DispatcherContext) => {
    throwIfAborted(context.signal);
    const result = await handler(input, context);
    throwIfAborted(context.signal);
    if (isRecord(result) && result.ok === true && 'data' in result && 'tier' in result) {
      return result as RemoteToolResult;
    }
    const outputs =
      isRecord(result) && Array.isArray(result.outputs)
        ? (result.outputs as RemoteFileOutput[])
        : undefined;
    const textSummary =
      isRecord(result) && typeof result.textSummary === 'string' ? result.textSummary : undefined;
    return {
      ok: true,
      tier: resultTier(context.tool),
      data: result,
      ...(outputs ? { outputs } : {}),
      ...(textSummary ? { textSummary } : {}),
    };
  };
}
