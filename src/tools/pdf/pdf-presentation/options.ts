import { field, type Fields, type FieldValues } from '@/lib/fields';
import { s } from './strings';

export const fields = {
  fitMode: field.segmented(s.fitMode, { contain: s.fitSlide, width: s.fitWidth }, 'contain'),
  showTimer: field.toggle(s.showTimer, true),
  laserColor: field.color(s.laserColor, '#ef4444'),
} satisfies Fields;

export type Options = FieldValues<typeof fields>;
