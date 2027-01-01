import type { CategoryId } from '@/content/categories';
import { allToolFields } from '@/generated/all-fields';
import { isToolError } from '@/lib/errors';
import type { Fields } from '@/lib/fields';
import { toolId as getToolId } from '@/lib/tool';
import { getToolById } from '@/site/registry';
import { resolveHostId, TIER_B_SUPPORTED_IDS, tierOf } from '@/oaw/tiers';
import {
  RemoteTierError,
  type RemoteToolInput,
  type RemoteToolResult,
  type ToolDispatcher,
} from './types';

export {
  RemoteTierError,
  type DispatcherContext,
  type RemoteFileInput,
  type RemoteFileOutput,
  type RemoteToolInput,
  type RemoteToolResult,
  type ToolDispatcher,
} from './types';

const TIER_A_TIMEOUT_MS = 15_000;
const TIER_B_TIMEOUT_MS = 25_000;

type CategoryModule = { dispatchers: Record<string, ToolDispatcher> };

const moduleCache = new Map<CategoryId, Promise<Record<string, ToolDispatcher>>>();

function importCategoryModule(category: CategoryId): Promise<CategoryModule> {
  switch (category) {
    case 'business':
      return import('./categories/business');
    case 'calc':
      return import('./categories/calc');
    case 'code':
      return import('./categories/code');
    case 'data':
      return import('./categories/data');
    case 'design':
      return import('./categories/design');
    case 'files':
      return import('./categories/files');
    case 'image':
      return import('./categories/image');
    case 'media':
      return import('./categories/media');
    case 'pdf':
      return import('./categories/pdf');
    case 'security':
      return import('./categories/security');
    case 'social':
      return import('./categories/social');
    case 'text':
      return import('./categories/text');
  }
}

export function loadCategoryDispatchers(
  category: CategoryId,
): Promise<Record<string, ToolDispatcher>> {
  let pending = moduleCache.get(category);
  if (!pending) {
    pending = importCategoryModule(category).then((mod) => mod.dispatchers);
    moduleCache.set(category, pending);
  }
  return pending;
}

export async function getDispatcherForTool(toolId: string): Promise<ToolDispatcher | null> {
  const tool = getToolById(toolId);
  if (!tool) return null;
  const hostId = resolveHostId(tool);
  const host = getToolById(hostId);
  if (!host) return null;

  const tier = tierOf(host);
  if (tier === 'browser-only') return null;
  if (tier === 'worker-wasm' && !TIER_B_SUPPORTED_IDS.has(hostId)) return null;

  const map = await loadCategoryDispatchers(host.category);
  return map[hostId] ?? null;
}

export async function hasDispatcher(toolId: string): Promise<boolean> {
  return (await getDispatcherForTool(toolId)) !== null;
}

export async function dispatchTool(
  toolId: string,
  input: RemoteToolInput,
  signal?: AbortSignal,
): Promise<RemoteToolResult> {
  const tool = getToolById(toolId);
  if (!tool) {
    throw new RemoteTierError(404, 'tool_not_found', `Unknown tool: ${toolId}`);
  }

  const hostId = resolveHostId(tool);
  const host = getToolById(hostId);
  if (!host) {
    throw new RemoteTierError(404, 'tool_not_found', `Unknown host tool: ${hostId}`);
  }

  const tier = tierOf(host);
  if (tier === 'browser-only') {
    throw new RemoteTierError(
      403,
      'browser_only_tier_c',
      `Tool "${toolId}" is browser-only (Tier C) and runs exclusively client-side.`,
    );
  }
  if (tier === 'worker-wasm' && !TIER_B_SUPPORTED_IDS.has(hostId)) {
    throw new RemoteTierError(
      501,
      'remote_adapter_unsupported',
      `Tool "${toolId}" (Tier B) requires browser APIs unavailable in remote execution.`,
    );
  }

  const map = await loadCategoryDispatchers(host.category);
  const dispatcher = map[hostId];
  if (!dispatcher) {
    throw new RemoteTierError(
      501,
      'remote_adapter_unsupported',
      `No remote dispatcher registered for "${hostId}".`,
    );
  }

  const fields: Fields = allToolFields[hostId] ?? allToolFields[getToolId(tool)] ?? {};
  const timeoutMs = tier === 'worker-wasm' ? TIER_B_TIMEOUT_MS : TIER_A_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const execution = dispatcher(input ?? {}, {
      tool,
      fields,
      signal: controller.signal,
    });
    const timeoutGuard = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          if (timedOut) {
            reject(
              new RemoteTierError(
                504,
                'execution_timeout',
                `Tool "${toolId}" exceeded the ${Math.round(timeoutMs / 1000)}s execution limit.`,
              ),
            );
          } else {
            reject(new RemoteTierError(499, 'request_aborted', 'Execution was aborted.'));
          }
        },
        { once: true },
      );
    });
    return await Promise.race([execution, timeoutGuard]);
  } catch (error) {
    if (timedOut) {
      throw new RemoteTierError(
        504,
        'execution_timeout',
        `Tool "${toolId}" exceeded the ${Math.round(timeoutMs / 1000)}s execution limit.`,
      );
    }
    if (error instanceof RemoteTierError || isToolError(error)) {
      throw error;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
