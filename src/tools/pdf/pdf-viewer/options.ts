import { type Fields, type FieldValues } from '@/lib/fields';

export const fields = {} satisfies Fields;

export type Options = FieldValues<typeof fields>;
