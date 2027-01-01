'use client';

import type { RefObject } from 'react';
import { downloadBlob } from '@/lib/download';
import { ToolError } from '@/lib/errors';
import { startingValues, type FieldValue, type Fields } from '@/lib/fields';
import {
  MAX_CANVAS_SIDE,
  SMALL_CANVAS_PIXELS,
  canvasToBlob,
  decodeImage,
  maxCanvasPixels,
  mimeFromName,
  releaseCanvas,
  type OutputFile,
} from '@/lib/files';
import {
  admitFiles,
  fileLimitError,
  resolveLimits,
  textLimitError,
  type ResolvedLimits,
} from '@/lib/limits';
import { calculationSummary, inputLines } from '@/lib/summary';
import { fieldsToJsonSchema } from '@/lib/tool-schema';
import { s } from '@/strings/ui/webmcp';
import type { ToolRuntime } from './tool-runtime';
import type { WebMcpClient, WebMcpFileInput, WebMcpFileOutput, WebMcpToolSpec } from './webmcp';

type ModelContextToolDescriptor = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>, client?: WebMcpClient) => Promise<unknown> | unknown;
};

type ModelContextRegistration = { unregister?: () => void } | void;

type ModelContextApi = {
  registerTool: (tool: ModelContextToolDescriptor) => ModelContextRegistration;
  unregisterTool?: (name: string) => void;
};

const CANVAS_MIME = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
} as const;

const CANVAS_EXT = {
  png: 'png',
  jpeg: 'jpg',
  webp: 'webp',
} as const;

const FILE_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    mimeType: { type: 'string' },
    base64: { type: 'string' },
  },
  required: ['name', 'base64'],
  additionalProperties: false,
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFileInput(value: unknown): value is WebMcpFileInput {
  return isRecord(value) && typeof value.name === 'string' && typeof value.base64 === 'string';
}

function toolNameFor(runtime: ToolRuntime | null, spec: WebMcpToolSpec<Fields>): string {
  if (spec.kind === 'custom' && spec.name) return spec.name;
  const raw = runtime?.id ?? spec.kind;
  return `fenix_${raw.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '')}`;
}

function decodeBase64File(input: WebMcpFileInput): File {
  const raw = input.base64;
  const comma = raw.startsWith('data:') ? raw.indexOf(',') : -1;
  const base64 = comma >= 0 ? raw.slice(comma + 1) : raw;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const type = input.mimeType || mimeFromName(input.name);
  return new File([bytes], input.name, { type });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function encodeOutputFile(file: OutputFile): Promise<WebMcpFileOutput> {
  const mimeType = file.blob.type || mimeFromName(file.name);
  return {
    name: file.name,
    mimeType,
    size: file.blob.size,
    base64: await blobToBase64(file.blob),
  };
}

function extractOptionValues(
  fields: Fields | undefined,
  specInitial: Readonly<Record<string, unknown>> | undefined,
  runtimeInitial: Readonly<Record<string, FieldValue>> | undefined,
  input: Record<string, unknown>,
) {
  if (!fields) return {};
  const rawOptions = isRecord(input.options) ? input.options : input;
  return startingValues(fields, {
    ...specInitial,
    ...runtimeInitial,
    ...rawOptions,
  });
}

function optionSchemaFor(
  fields: Fields | undefined,
  specInitial: Readonly<Record<string, unknown>> | undefined,
  runtimeInitial: Readonly<Record<string, FieldValue>> | undefined,
) {
  if (!fields || Object.keys(fields).length === 0) return null;
  const mergedDefaults: Record<string, FieldValue> = {};
  for (const [key, val] of Object.entries({ ...specInitial, ...runtimeInitial })) {
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      mergedDefaults[key] = val;
    }
  }
  const { properties, required } = fieldsToJsonSchema(fields, mergedDefaults);
  return {
    type: 'object',
    properties,
    required,
    additionalProperties: false,
  };
}

async function confirmUserDownload(
  client: WebMcpClient | undefined,
  files: readonly OutputFile[],
): Promise<void> {
  const promptText =
    files.length === 1 ? s.confirmDownload(files[0]!.name) : s.confirmDownloads(files.length);
  if (client && typeof client.requestUserInteraction === 'function') {
    const confirmed = await client.requestUserInteraction(() => window.confirm(promptText));
    if (!confirmed) throw new ToolError(s.downloadDenied);
    return;
  }
  throw new ToolError(s.downloadDenied);
}

function extractFiles(input: Record<string, unknown>): File[] {
  const rawList: WebMcpFileInput[] = [];
  if (Array.isArray(input.files)) {
    for (const item of input.files) {
      if (isFileInput(item)) rawList.push(item);
    }
  } else if (isFileInput(input.file)) {
    rawList.push(input.file);
  }
  return rawList.map(decodeBase64File);
}

function buildInputSchema(
  spec: WebMcpToolSpec<Fields>,
  runtime: ToolRuntime | null,
  limits: ResolvedLimits,
): Record<string, unknown> {
  if (spec.kind === 'custom') {
    const base = spec.inputSchema ?? {
      type: 'object',
      properties: {},
      additionalProperties: false,
    };
    const optionsSchema = optionSchemaFor(spec.fields, spec.initialValues, runtime?.initialValues);
    if (!optionsSchema || 'options' in base.properties) return base;
    return {
      ...base,
      properties: {
        ...base.properties,
        options: optionsSchema,
      },
    };
  }

  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const optionsSchema = optionSchemaFor(
    spec.fields,
    'initialValues' in spec ? spec.initialValues : undefined,
    runtime?.initialValues,
  );

  switch (spec.kind) {
    case 'calculator':
      break;
    case 'text-transform':
      properties.text = { type: 'string', maxLength: limits.maxTextBytes };
      if (!spec.runOnEmpty) required.push('text');
      break;
    case 'generator':
      if (spec.bulk !== false) {
        properties.count = {
          type: 'integer',
          minimum: 1,
          maximum: spec.bulk?.max ?? 500,
          default: spec.bulk?.default ?? 1,
        };
      }
      break;
    case 'inspector': {
      const source = spec.source ?? 'text';
      if (source === 'text' || source === 'both') {
        properties.text = { type: 'string', maxLength: limits.maxTextBytes };
      }
      if (source === 'file' || source === 'both') {
        properties.file = FILE_ITEM_SCHEMA;
      }
      if (source === 'text') required.push('text');
      else if (source === 'file') required.push('file');
      break;
    }
    case 'file-converter': {
      const minItems =
        spec.mode === 'combine' ? (spec.minFiles ?? runtime?.files?.minFiles ?? 1) : 1;
      const multiple = spec.mode === 'combine' ? true : (spec.multiple ?? limits.maxFiles !== 1);
      if (!multiple) {
        properties.file = FILE_ITEM_SCHEMA;
      }
      properties.files = {
        type: 'array',
        items: FILE_ITEM_SCHEMA,
        minItems,
        maxItems: limits.maxFiles,
      };
      properties.download = { type: 'boolean', default: false };
      break;
    }
    case 'visual': {
      if (spec.canvas && spec.source) {
        properties.file = FILE_ITEM_SCHEMA;
        if (spec.source.required !== false) required.push('file');
      }
      if (spec.canvas) {
        const formats = spec.canvas.formats ?? ['png'];
        properties.format = { type: 'string', enum: formats, default: formats[0] ?? 'png' };
        properties.download = { type: 'boolean', default: false };
      }
      break;
    }
  }

  if (optionsSchema) properties.options = optionsSchema;

  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

async function runTool(
  spec: WebMcpToolSpec<Fields>,
  runtime: ToolRuntime | null,
  input: Record<string, unknown>,
  client: WebMcpClient | undefined,
): Promise<unknown> {
  const limits = resolveLimits(runtime?.limits, runtime?.files);
  const controller = new AbortController();
  const { signal } = controller;

  switch (spec.kind) {
    case 'calculator': {
      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const readout = spec.compute(values);
      const summary = calculationSummary({
        title: runtime?.title,
        inputs: inputLines(spec.fields, values),
        readout,
      });
      return { readout, summary };
    }

    case 'text-transform': {
      const text = typeof input.text === 'string' ? input.text : '';
      if (!text && !spec.runOnEmpty) throw new ToolError(s.missingTextInput);
      const limitErr = textLimitError(text, limits);
      if (limitErr) throw limitErr;
      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const result = await spec.transform(text, values, signal);
      return typeof result === 'string'
        ? { output: result, notice: undefined }
        : { output: result.output, notice: result.notice };
    }

    case 'generator': {
      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const maxCount = spec.bulk === false ? 1 : (spec.bulk?.max ?? 500);
      const defaultCount = spec.bulk === false ? 1 : (spec.bulk?.default ?? 1);
      const rawCount = typeof input.count === 'number' ? input.count : defaultCount;
      const amount = Math.min(maxCount, Math.max(1, Math.floor(rawCount) || 1));
      const results: string[] = [];
      for (let i = 0; i < amount; i += 1) {
        signal.throwIfAborted();
        results.push(await spec.generate(values, i));
      }
      return { results, joined: results.join('\n') };
    }

    case 'inspector': {
      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const source = spec.source ?? 'text';
      const context = { signal, progress: () => {} };
      const rawFile = isFileInput(input.file)
        ? input.file
        : Array.isArray(input.files) && isFileInput(input.files[0])
          ? input.files[0]
          : null;

      if (source !== 'text' && rawFile) {
        const file = decodeBase64File(rawFile);
        const limitErr = fileLimitError(file, limits);
        if (limitErr) throw limitErr;
        const readout = await spec.inspect({ text: '', file }, values, context);
        return { readout };
      }

      if (source !== 'file' && typeof input.text === 'string') {
        if (!input.text) throw new ToolError(s.missingTextInput);
        const limitErr = textLimitError(input.text, limits);
        if (limitErr) throw limitErr;
        const readout = await spec.inspect({ text: input.text, file: null }, values, context);
        return { readout };
      }

      throw new ToolError(source === 'file' ? s.missingFileInput : s.missingTextInput);
    }

    case 'file-converter': {
      const files = extractFiles(input);
      if (files.length === 0) throw new ToolError(s.missingFileInput);
      const minFiles =
        spec.mode === 'combine' ? (spec.minFiles ?? runtime?.files?.minFiles ?? 1) : 1;
      if (files.length < minFiles) throw new ToolError(s.tooFewFiles(minFiles));

      const admitted = admitFiles(files, limits);
      if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0]!);

      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const context = { signal, progress: () => {} };
      const produced: OutputFile[] = [];

      if (spec.mode === 'combine') {
        if (!spec.combine) throw new ToolError(s.unknownToolKind);
        const out = await spec.combine(admitted.accepted, values, context);
        produced.push(...(Array.isArray(out) ? out : [out]));
      } else {
        if (!spec.convert) throw new ToolError(s.unknownToolKind);
        for (const file of admitted.accepted) {
          signal.throwIfAborted();
          const out = await spec.convert(file, values, context);
          produced.push(...(Array.isArray(out) ? out : [out]));
        }
      }

      if (input.download === true && produced.length > 0) {
        await confirmUserDownload(client, produced);
        for (const item of produced) {
          downloadBlob(item.blob, item.name);
        }
      }

      const outputs = await Promise.all(produced.map(encodeOutputFile));
      return { outputs };
    }

    case 'visual': {
      if (!spec.canvas && !spec.exports && !spec.code) {
        throw new ToolError(s.previewOnlyUnsupported);
      }
      const values = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      const snippets = spec.code ? spec.code(values) : undefined;
      const serializedExports = spec.exports
        ? await Promise.all(
            spec.exports(values).map(async (item) => {
              const built = await item.build();
              if (typeof built === 'string') {
                return {
                  label: item.label,
                  filename: item.filename,
                  mimeType: item.mime ?? 'text/plain',
                  text: built,
                };
              }
              return {
                label: item.label,
                filename: item.filename,
                mimeType: item.mime ?? (built.type || 'application/octet-stream'),
                size: built.size,
                base64: await blobToBase64(built),
              };
            }),
          )
        : undefined;

      if (!spec.canvas) {
        return {
          snippets: snippets ?? [],
          exports: serializedExports ?? [],
        };
      }

      const rawFile = isFileInput(input.file)
        ? input.file
        : Array.isArray(input.files) && isFileInput(input.files[0])
          ? input.files[0]
          : null;

      let bitmap: ImageBitmap | null = null;
      if (spec.source) {
        if (!rawFile && spec.source.required !== false) {
          throw new ToolError(s.missingFileInput);
        }
        if (rawFile) {
          const file = decodeBase64File(rawFile);
          const limitErr = fileLimitError(file, limits);
          if (limitErr) throw limitErr;
          bitmap = spec.source.decode
            ? await spec.source.decode(file, { signal })
            : await decodeImage(file);
        }
      }

      let element: HTMLCanvasElement | null = null;
      try {
        const rawSize = spec.canvas.size(values, bitmap);
        const width = Math.max(1, Math.round(rawSize.width));
        const height = Math.max(1, Math.round(rawSize.height));
        if (
          width > MAX_CANVAS_SIDE ||
          height > MAX_CANVAS_SIDE ||
          (width * height > SMALL_CANVAS_PIXELS && width * height > maxCanvasPixels())
        ) {
          throw new ToolError(s.outputTooLarge(width, height));
        }

        element = document.createElement('canvas');
        element.width = width;
        element.height = height;
        const context = element.getContext(
          '2d',
          spec.canvas.readsPixels ? { willReadFrequently: true } : undefined,
        );
        if (!context) throw new ToolError(s.noDrawingSurface);
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, width, height);
        await spec.canvas.draw(context, values, { width, height, source: bitmap, signal });

        const allowedFormats = spec.canvas.formats ?? ['png'];
        const requested = typeof input.format === 'string' ? input.format : allowedFormats[0];
        const format = (allowedFormats as readonly string[]).includes(requested ?? '')
          ? (requested as keyof typeof CANVAS_MIME)
          : (allowedFormats[0] ?? 'png');
        const mime = CANVAS_MIME[format];
        const blob = await canvasToBlob(element, mime, format === 'png' ? undefined : 0.92);
        const baseName =
          (typeof spec.canvas.filename === 'function'
            ? spec.canvas.filename(values)
            : spec.canvas.filename) ?? 'image';
        const outputFile: OutputFile = { name: `${baseName}.${CANVAS_EXT[format]}`, blob };

        if (input.download === true) {
          await confirmUserDownload(client, [outputFile]);
          downloadBlob(outputFile.blob, outputFile.name);
        }

        return {
          width,
          height,
          outputs: [await encodeOutputFile(outputFile)],
          ...(snippets ? { snippets } : {}),
          ...(serializedExports ? { exports: serializedExports } : {}),
        };
      } finally {
        bitmap?.close();
        releaseCanvas(element);
      }
    }

    case 'custom': {
      const options = extractOptionValues(
        spec.fields,
        spec.initialValues,
        runtime?.initialValues,
        input,
      );
      return await spec.execute(input, {
        signal,
        client,
        runtime,
        options,
        decodeFile: decodeBase64File,
        encodeFile: encodeOutputFile,
        confirmDownload: async (filename: string) => {
          await confirmUserDownload(client, [{ name: filename, blob: new Blob() }]);
        },
      });
    }
  }
}

/**
 * Registers the current tool in `navigator.modelContext` and returns an
 * unregister cleanup callback.
 */
export function registerWebMcpTool(
  specRef: RefObject<WebMcpToolSpec<Fields> | null>,
  runtimeRef: RefObject<ToolRuntime | null>,
): () => void {
  const spec = specRef.current;
  const runtime = runtimeRef.current;
  if (!spec || typeof navigator === 'undefined' || !('modelContext' in navigator)) {
    return () => {};
  }
  if (spec.kind === 'visual' && !spec.canvas && !spec.exports && !spec.code) {
    return () => {};
  }

  const modelContext = (navigator as Navigator & { modelContext?: ModelContextApi }).modelContext;
  if (!modelContext || typeof modelContext.registerTool !== 'function') {
    return () => {};
  }

  const name = toolNameFor(runtime, spec);
  const limits = resolveLimits(runtime?.limits, runtime?.files);
  const readOnlyHint =
    spec.kind === 'calculator' || (spec.kind === 'custom' && spec.readOnlyHint === true);

  const descriptor: ModelContextToolDescriptor = {
    name,
    description: runtime?.title ?? s.defaultToolDescription,
    inputSchema: buildInputSchema(spec, runtime, limits),
    ...(readOnlyHint ? { annotations: { readOnlyHint: true } } : {}),
    execute: async (input, client) => {
      const currentSpec = specRef.current;
      if (!currentSpec) throw new ToolError(s.unknownToolKind);
      return await runTool(currentSpec, runtimeRef.current, isRecord(input) ? input : {}, client);
    },
  };

  const registration = modelContext.registerTool(descriptor);
  return () => {
    if (
      registration &&
      typeof registration === 'object' &&
      typeof registration.unregister === 'function'
    ) {
      registration.unregister();
    } else if (typeof modelContext.unregisterTool === 'function') {
      modelContext.unregisterTool(name);
    }
  };
}
