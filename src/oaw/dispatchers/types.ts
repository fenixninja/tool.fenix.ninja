import type { Fields } from '@/lib/fields';
import type { ResolvedTool } from '@/lib/tool';

export type RemoteFileInput = {
  name: string;
  mimeType?: string;
  base64: string;
};

export type RemoteFileOutput = {
  name: string;
  mimeType: string;
  size: number;
  base64: string;
};

export type RemoteToolInput = {
  text?: string;
  file?: RemoteFileInput;
  files?: RemoteFileInput[];
  count?: number;
  options?: Record<string, unknown>;
};

export type RemoteToolResult = {
  ok: true;
  tier: 'isomorphic' | 'worker-wasm';
  data: unknown;
  outputs?: RemoteFileOutput[];
  textSummary?: string;
};

export type DispatcherContext = {
  tool: ResolvedTool;
  fields: Fields;
  signal: AbortSignal;
};

export type ToolDispatcher = (
  input: RemoteToolInput,
  context: DispatcherContext,
) => Promise<RemoteToolResult>;

export class RemoteTierError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.name = 'RemoteTierError';
    this.status = status;
    this.code = code;
  }
}
