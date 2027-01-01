import { ToolError } from '@/lib/errors';
import { bytesToBlob, readBytes } from '@/lib/files-basic';
import { admitFiles, fileLimitError, resolveLimits } from '@/lib/limits';
import {
  describeOutcome as describeGifResizeOutcome,
  outputName as gifResizeOutputName,
  shrinkGif,
} from '@/tools/image/gif-resizer-optimizer/logic';
import type { Options as GifResizeOptions } from '@/tools/image/gif-resizer-optimizer/options';
import {
  changeSpeed,
  describePlan as describeGifSpeedPlan,
  openGif,
  outputName as gifSpeedOutputName,
  planDelays,
} from '@/tools/image/gif-speed-changer/logic';
import type { Options as GifSpeedOptions } from '@/tools/image/gif-speed-changer/options';
import { formatOf, setDpi } from '@/tools/image/image-dpi-changer/logic';
import type {
  Options as DpiOptions,
  fields as dpiFields,
} from '@/tools/image/image-dpi-changer/options';
import { inspectPhoto } from '@/tools/image/image-metadata-viewer/logic';
import {
  buildAssembledPrompt,
  createInitialBuilderState,
  styleDatabase,
  type PromptBuilderState,
} from '@/tools/image/image-prompt-builder/logic';
import { fileStem, placeholderSvg } from '@/tools/image/placeholder-image-generator/logic';
import type {
  Options as PlaceholderOptions,
  fields as placeholderFields,
} from '@/tools/image/placeholder-image-generator/options';
import {
  adaptCustom,
  adaptFileConverter,
  adaptInspector,
  adaptVisual,
  encodeRemoteFile,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'image/gif-resizer-optimizer': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required "file" input.');
    const limits = resolveLimits(tool.limits, tool.accepts);
    const admitted = admitFiles([file], limits);
    if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');
    const options = resolveOptions(fields, tool, input.options) as GifResizeOptions;
    const bytes = await readBytes(file);
    const outcome = await shrinkGif(bytes, options, { signal });
    const outName = gifResizeOutputName(file.name);
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(outcome.bytes, 'image/gif'),
    });
    const readout = describeGifResizeOutcome(outcome, bytes.byteLength, outcome.bytes.byteLength);
    return {
      data: {
        before: outcome.before,
        after: outcome.after,
        notes: outcome.notes,
        readout,
      },
      outputs: [outFile],
      textSummary: readout.summary?.text ?? outName,
    };
  }),

  'image/gif-speed-changer': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required "file" input.');
    const limits = resolveLimits(tool.limits, tool.accepts);
    const err = fileLimitError(file, limits);
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as GifSpeedOptions;
    const bytes = await readBytes(file);
    const gif = openGif(bytes);
    const plan = planDelays(
      gif.frames.map((frame) => frame.delayMs),
      options,
    );
    const outBytes = await changeSpeed(bytes, options, { signal });
    const outName = gifSpeedOutputName(file.name, options.speed, options.order);
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(outBytes, 'image/gif'),
    });
    const readout = describeGifSpeedPlan(plan);
    return {
      data: { plan, readout },
      outputs: [outFile],
      textSummary: readout.summary?.text ?? outName,
    };
  }),

  'image/image-dpi-changer': adaptFileConverter<typeof dpiFields>({
    mode: 'each',
    convert: async (file, options: DpiOptions, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const result = setDpi(bytes, options.dpi);
      const type = formatOf(result.bytes) === 'png' ? 'image/png' : 'image/jpeg';
      return { name: file.name, blob: bytesToBlob(result.bytes, type) };
    },
  }),

  'image/image-metadata-viewer': adaptInspector(
    async ({ file }, _options, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return inspectPhoto(bytes);
    },
    { source: 'file' },
  ),

  'image/image-prompt-builder': adaptCustom((input) => {
    const rawOpts = input.options ?? {};
    const state: PromptBuilderState = createInitialBuilderState(styleDatabase);
    if (typeof input.text === 'string' && input.text.trim()) {
      state.baseSubject = input.text.trim();
    } else if (typeof rawOpts.baseSubject === 'string') {
      state.baseSubject = rawOpts.baseSubject;
    } else {
      state.baseSubject = styleDatabase.previewDefaults.baseSubject;
    }
    if (typeof rawOpts.globalNegativePrompt === 'string') {
      state.globalNegativePrompt = rawOpts.globalNegativePrompt;
    }
    if (typeof rawOpts.includeNegativeBlock === 'boolean') {
      state.includeNegativeBlock = rawOpts.includeNegativeBlock;
    }
    if (
      rawOpts.categories &&
      typeof rawOpts.categories === 'object' &&
      !Array.isArray(rawOpts.categories)
    ) {
      for (const [catId, sel] of Object.entries(
        rawOpts.categories as Record<string, Record<string, unknown>>,
      )) {
        const target = state.categories[catId];
        if (!target || !sel || typeof sel !== 'object') continue;
        if (typeof sel.promptId === 'string' || sel.promptId === null) {
          target.promptId = sel.promptId;
        }
        if (Array.isArray(sel.promptIds)) {
          target.promptIds = sel.promptIds.filter((x): x is string => typeof x === 'string');
        }
        if (typeof sel.customText === 'string') target.customText = sel.customText;
        if (Array.isArray(sel.selectedNegatives)) {
          target.selectedNegatives = sel.selectedNegatives.filter(
            (x): x is string => typeof x === 'string',
          );
        }
        if (typeof sel.customNegativeText === 'string') {
          target.customNegativeText = sel.customNegativeText;
        }
      }
    }
    const assembled = buildAssembledPrompt(state, styleDatabase);
    return {
      data: assembled,
      textSummary: assembled.fullPrompt,
    };
  }),

  'image/placeholder-image-generator': adaptVisual<typeof placeholderFields>({
    code: (values: PlaceholderOptions) => [{ label: 'SVG markup', text: placeholderSvg(values) }],
    exports: (values: PlaceholderOptions) => [
      {
        label: 'Download SVG',
        filename: `${fileStem(Math.round(values.width), Math.round(values.height))}.svg`,
        mime: 'image/svg+xml',
        build: () => placeholderSvg(values),
      },
    ],
  }),
};
