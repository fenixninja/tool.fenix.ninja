import { field, type Fields, type FieldValues } from '@/lib/fields';
import { s } from './strings';

export const fields = {
  mode: field.segmented(s.mode, { vector: s.vectorFlatten, rasterize: s.rasterizePages }, 'vector'),
  dpi: field.select(
    s.dpi,
    { '72': s.dpi72, '150': s.dpi150, '200': s.dpi200, '300': s.dpi300 },
    '150',
    { when: (v) => v.mode === 'rasterize' },
  ),
  quality: field.slider(
    s.quality,
    85,
    { min: 40, max: 100, step: 5, unit: '%' },
    { when: (v) => v.mode === 'rasterize' },
  ),
} satisfies Fields;

export type Options = FieldValues<typeof fields>;
