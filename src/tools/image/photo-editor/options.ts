import { field, type Fields, type FieldValues } from '@/lib/fields';
import { s } from './strings';

export const fields = {
  tab: field.segmented(
    s.tabLabel,
    {
      crop: s.tabCrop,
      adjust: s.tabAdjust,
      filters: s.tabFilters,
      annotate: s.tabAnnotate,
    },
    'crop',
  ),
  format: field.select(
    s.saveAs,
    { png: s.formatPng, jpeg: s.formatJpeg, webp: s.formatWebp },
    'png',
  ),
  quality: field.slider(
    s.quality,
    90,
    { min: 1, max: 100, step: 1, unit: s.percentUnit },
    { help: s.qualityHelp, when: (v) => v.format !== 'png' },
  ),
} satisfies Fields;

export type Options = FieldValues<typeof fields>;
