import {
  NO_TAPS,
  addTap,
  resetMs,
  tapReadout,
  type TapSeries,
} from '@/tools/media/tap-tempo/logic';
import type {
  Inputs as TapTempoInputs,
  fields as tapTempoFields,
} from '@/tools/media/tap-tempo/options';
import { convertSubtitles } from '@/tools/media/subtitle-converter/logic';
import type {
  Options as SubtitleConvertOptions,
  fields as subtitleConvertFields,
} from '@/tools/media/subtitle-converter/options';
import { shiftSubtitles } from '@/tools/media/subtitle-sync-shifter/logic';
import type {
  Options as SubtitleShiftOptions,
  fields as subtitleShiftFields,
} from '@/tools/media/subtitle-sync-shifter/options';
import { adaptCalculator, adaptTextTransform } from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'media/subtitle-converter': adaptTextTransform<typeof subtitleConvertFields>(
    (input, options: SubtitleConvertOptions) => {
      const { output, notice, tone } = convertSubtitles(input, options);
      return { output, notice: { tone, text: notice } };
    },
  ),

  'media/subtitle-sync-shifter': adaptTextTransform<typeof subtitleShiftFields>(
    (input, options: SubtitleShiftOptions) => {
      const { output, notice, tone } = shiftSubtitles(input, options);
      return { output, notice: { tone, text: notice } };
    },
  ),

  'media/tap-tempo': adaptCalculator<typeof tapTempoFields>((values: TapTempoInputs) => {
    const series: TapSeries = addTap(addTap(NO_TAPS, 1000, resetMs(values)), 1500, resetMs(values));
    return tapReadout(series, values, true);
  }),
};
