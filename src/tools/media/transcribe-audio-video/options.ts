import { field, type Fields, type FieldValues } from '@/lib/fields';
import { s } from './strings';

export const fields = {
  language: field.select(
    s.languageLabel,
    {
      es: s.langEs,
      en: s.langEn,
      pt: s.langPt,
      it: s.langIt,
      fr: s.langFr,
      de: s.langDe,
      ru: s.langRu,
      uk: s.langUk,
    },
    'es',
  ),
  format: field.select(
    s.formatLabel,
    {
      txt: s.formatTxt,
      srt: s.formatSrt,
      vtt: s.formatVtt,
    },
    'txt',
  ),
} satisfies Fields;

export type Options = FieldValues<typeof fields>;
