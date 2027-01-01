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
import { adaptCalculator, adaptFileConverter, adaptTextTransform } from '../adapters';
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

  'media/transcribe-audio-video': adaptFileConverter({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const [
        { decodeAudio, probeDuration },
        { downmixAndResampleTo16k, transcribePcm16k },
        { resolveTranscriptOutput },
      ] = await Promise.all([
        import('@/engines/audio-buffer'),
        import('@/lib/vendor/tinyasr'),
        import('@/tools/media/transcribe-audio-video/logic'),
      ]);
      const plan = resolveTranscriptOutput(file.name, options);
      const duration = await probeDuration(file);
      const decoded = await decodeAudio(file, { expectedSeconds: duration, signal });
      const pcm16k = downmixAndResampleTo16k(decoded.channels, decoded.sampleRate);
      const result = await transcribePcm16k(pcm16k, {
        language: plan.language,
        signal,
      });
      const content =
        plan.format === 'srt' ? result.srt : plan.format === 'vtt' ? result.vtt : result.text;
      return {
        name: plan.outName,
        blob: new Blob([content], { type: plan.mimeType }),
      };
    },
  }),

  'media/text-to-speech': async (input, { signal }) => {
    const text = (input.text || '').trim();
    if (!text) throw new Error('Text input is required to synthesize Spanish speech.');
    const { resampleToRateMono, synthesizeSpanishSpeech } = await import('@/lib/vendor/pocket-tts');
    let referenceAudio24k: Float32Array | undefined;
    const ref = input.files?.[0] ?? input.file;
    if (ref) {
      const bin = atob(ref.base64);
      const raw = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) raw[i] = bin.charCodeAt(i);
      const file = new File([raw], ref.name, { type: ref.mimeType || 'audio/wav' });
      const { decodeAudio, probeDuration } = await import('@/engines/audio-buffer');
      const duration = await probeDuration(file);
      const decoded = await decodeAudio(file, { expectedSeconds: duration, signal });
      referenceAudio24k = resampleToRateMono(decoded.channels, decoded.sampleRate, 24_000);
    }
    const res = await synthesizeSpanishSpeech(text, {
      voice: 'alba',
      referenceAudio24k,
      signal,
    });
    const bytes = new Uint8Array(await res.wavBlob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const base64 = btoa(binary);
    return {
      ok: true,
      tier: 'worker-wasm',
      data: {
        sampleRate: res.sampleRate,
        durationSeconds: Number(res.durationSeconds.toFixed(2)),
        voice: referenceAudio24k ? 'cloned' : 'alba',
      },
      outputs: [
        {
          name: 'spanish-speech.wav',
          mimeType: 'audio/wav',
          size: bytes.length,
          base64,
        },
      ],
      textSummary: `Synthesized ${res.durationSeconds.toFixed(1)}s of 24 kHz Spanish WAV audio.`,
    };
  },
};
