'use client';

import { useEffect, useRef } from 'react';
import type { FieldValue, Fields, FieldValues } from '@/lib/fields';
import type { OutputFile } from '@/lib/files';
import type { Readout, Tone } from '@/lib/readout';
import { useToolRuntime, type ToolRuntime } from './tool-runtime';

export type WebMcpFileInput = { name: string; mimeType?: string; base64: string };
export type WebMcpFileOutput = { name: string; mimeType: string; size: number; base64: string };

export type WebMcpClient = {
  requestUserInteraction?: <T>(callback: () => Promise<T> | T) => Promise<T>;
};

export type WebMcpCustomContext<F extends Fields = Fields> = {
  signal: AbortSignal;
  client?: WebMcpClient;
  runtime: ToolRuntime | null;
  options: FieldValues<F>;
  decodeFile: (input: WebMcpFileInput) => File;
  encodeFile: (file: OutputFile) => Promise<WebMcpFileOutput>;
  confirmDownload: (filename: string) => Promise<void>;
};

export type WebMcpJsonSchema = {
  type: 'object';
  properties: Record<string, unknown>;
  required?: readonly string[];
  additionalProperties?: boolean;
};

type FileContext = {
  signal: AbortSignal;
  progress: (fraction: number | null, label?: string) => void;
};

export type WebMcpToolSpec<F extends Fields = Fields> =
  | {
      kind: 'calculator';
      fields: F;
      compute(values: FieldValues<F>): Readout;
      initialValues?: Partial<FieldValues<F>>;
    }
  | {
      kind: 'text-transform';
      fields?: F;
      transform(
        input: string,
        options: FieldValues<F>,
        signal: AbortSignal,
      ):
        | string
        | { output: string; notice?: { tone: Tone; text: string } }
        | Promise<string | { output: string; notice?: { tone: Tone; text: string } }>;
      initialValues?: Partial<FieldValues<F>>;
      output?: {
        filename?: string | ((options: FieldValues<F>) => string);
        mime?: string;
      };
      runOnEmpty?: boolean;
    }
  | {
      kind: 'generator';
      fields?: F;
      generate(options: FieldValues<F>, index: number): string | Promise<string>;
      initialValues?: Partial<FieldValues<F>>;
      bulk?: { default?: number; max?: number } | false;
      filename?: string;
    }
  | {
      kind: 'inspector';
      fields?: F;
      inspect(
        subject: { text: string; file: File | null },
        options: FieldValues<F>,
        context: FileContext,
      ): Readout | Promise<Readout>;
      initialValues?: Partial<FieldValues<F>>;
      source?: 'text' | 'file' | 'both';
    }
  | {
      kind: 'file-converter';
      mode: 'each' | 'combine';
      fields?: F;
      convert?(
        file: File,
        options: FieldValues<F>,
        context: FileContext,
      ): Promise<OutputFile | OutputFile[]>;
      combine?(
        files: File[],
        options: FieldValues<F>,
        context: FileContext,
      ): Promise<OutputFile | OutputFile[]>;
      initialValues?: Partial<FieldValues<F>>;
      minFiles?: number;
      multiple?: boolean;
      accept?: readonly string[];
    }
  | {
      kind: 'visual';
      fields: F;
      initialValues?: Partial<FieldValues<F>>;
      canvas?: {
        size(values: FieldValues<F>, source: ImageBitmap | null): { width: number; height: number };
        draw(
          context: CanvasRenderingContext2D,
          values: FieldValues<F>,
          environment: {
            width: number;
            height: number;
            source: ImageBitmap | null;
            signal?: AbortSignal;
          },
        ): void | Promise<void>;
        filename?: string | ((values: FieldValues<F>) => string);
        formats?: readonly ('png' | 'jpeg' | 'webp')[];
        readsPixels?: boolean;
      };
      source?: {
        accept?: readonly string[];
        required?: boolean;
        decode?(file: File, options?: { signal?: AbortSignal }): Promise<ImageBitmap>;
      };
      code?(values: FieldValues<F>): { label: string; text: string; filename?: string }[];
      exports?(values: FieldValues<F>): {
        label: string;
        filename: string;
        build: () => Blob | string | Promise<Blob | string>;
        mime?: string;
      }[];
    }
  | {
      kind: 'custom';
      name?: string;
      fields?: F;
      initialValues?: Readonly<Record<string, FieldValue>>;
      inputSchema?: WebMcpJsonSchema;
      readOnlyHint?: boolean;
      execute(
        input: Record<string, unknown>,
        context: WebMcpCustomContext<F>,
      ): Promise<unknown> | unknown;
    };

/**
 * Registers the active tool with `navigator.modelContext` when a WebMCP-capable
 * browser exposes it. Zero runtime code loads when `modelContext` is absent.
 */
export function useWebMcpTool<F extends Fields = Fields>(spec: WebMcpToolSpec<F> | null): void {
  const runtime = useToolRuntime();
  const specRef = useRef<WebMcpToolSpec<Fields> | null>(spec as WebMcpToolSpec<Fields> | null);
  const runtimeRef = useRef<ToolRuntime | null>(runtime);

  useEffect(() => {
    specRef.current = spec as WebMcpToolSpec<Fields> | null;
    runtimeRef.current = runtime;
  });

  const runtimeId = runtime?.id;
  const specKind = spec?.kind;

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('modelContext' in navigator) || !specRef.current) {
      return;
    }
    let active = true;
    let unregister: (() => void) | undefined;
    void import('./webmcp-runtime').then((mod) => {
      if (active) {
        unregister = mod.registerWebMcpTool(specRef, runtimeRef);
      }
    });
    return () => {
      active = false;
      unregister?.();
    };
  }, [runtimeId, specKind]);
}
