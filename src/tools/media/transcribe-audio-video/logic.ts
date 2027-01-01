export {
  downmixAndResampleTo16k,
  wordsToPlainText,
  wordsToSrt,
  wordsToVtt,
  type TinyAsrWord,
} from '@/lib/vendor/tinyasr';

export type TranscriptFormat = 'txt' | 'srt' | 'vtt';

export function resolveTranscriptOutput(
  fileName: string,
  options: Record<string, unknown>,
): {
  language: string;
  format: TranscriptFormat;
  outName: string;
  mimeType: string;
} {
  const language =
    typeof options.language === 'string' && options.language ? options.language : 'es';
  const rawFmt = options.format;
  const format: TranscriptFormat = rawFmt === 'srt' || rawFmt === 'vtt' ? rawFmt : 'txt';
  const base = fileName.replace(/\.[^.]+$/, '') || 'transcript';
  const mimeType =
    format === 'srt'
      ? 'application/x-subrip'
      : format === 'vtt'
        ? 'text/vtt'
        : 'text/plain;charset=utf-8';
  return {
    language,
    format,
    outName: `${base}.${format}`,
    mimeType,
  };
}
