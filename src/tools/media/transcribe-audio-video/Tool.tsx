'use client';

import { FileConverterShell } from '@/shells';
import { fields } from './options';
import { s } from './strings';

export default function TranscribeAudioVideo() {
  return (
    <FileConverterShell
      fields={fields}
      actionLabel={s.action}
      dropTitle={s.dropTitle}
      dropHint={s.dropHint}
      zipName="transcripts.zip"
      describe={async (file) => {
        const [{ probeDuration }, { formatDuration }] = await Promise.all([
          import('@/engines/audio-buffer'),
          import('@/lib/format'),
        ]);
        const seconds = await probeDuration(file);
        return seconds === undefined ? undefined : formatDuration(seconds);
      }}
      convert={async (file, options, { signal, progress }) => {
        progress(null, s.decoding);
        const [
          { decodeAudio, probeDuration },
          { downmixAndResampleTo16k, transcribePcm16k },
          { ToolError, throwIfAborted },
          { resolveTranscriptOutput },
        ] = await Promise.all([
          import('@/engines/audio-buffer'),
          import('@/lib/vendor/tinyasr'),
          import('@/lib/errors'),
          import('./logic'),
        ]);

        const plan = resolveTranscriptOutput(file.name, options);
        try {
          const duration = await probeDuration(file);
          const decoded = await decodeAudio(file, { expectedSeconds: duration, signal });
          throwIfAborted(signal);

          const pcm16k = downmixAndResampleTo16k(decoded.channels, decoded.sampleRate);
          throwIfAborted(signal);

          const result = await transcribePcm16k(pcm16k, {
            language: plan.language,
            signal,
            onProgress: (fraction, stage) =>
              progress(fraction, stage === 'loading' ? s.loadingModel : s.transcribing),
          });

          const content =
            plan.format === 'srt' ? result.srt : plan.format === 'vtt' ? result.vtt : result.text;

          return {
            name: plan.outName,
            blob: new Blob([content], { type: plan.mimeType }),
          };
        } catch (err) {
          if (err instanceof ToolError || (err instanceof Error && err.name === 'AbortError')) {
            throw err;
          }
          throw new ToolError(err instanceof Error ? err.message : String(err));
        }
      }}
    />
  );
}
