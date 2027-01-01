import { describe, expect, it } from 'vitest';
import {
  downmixAndResampleTo16k,
  resolveTranscriptOutput,
  wordsToPlainText,
  wordsToSrt,
  wordsToVtt,
} from './logic';

describe('transcribe-audio-video logic', () => {
  it('formats words into plain text, SRT, and WebVTT', () => {
    const words = [
      { text: 'Hola', start: 0.2, end: 0.5 },
      { text: 'mundo', start: 0.6, end: 1.0 },
      { text: '\n\n', start: 1.5 },
      { text: 'Segunda', start: 2.0, end: 2.4 },
      { text: 'linea', start: 2.5, end: 2.9 },
    ];
    expect(wordsToPlainText(words)).toBe('Hola mundo\n\nSegunda linea');
    expect(wordsToSrt(words)).toContain('00:00:00,200 --> 00:00:01,000\nHola mundo');
    expect(wordsToSrt(words)).toContain('00:00:02,000 --> 00:00:02,900\nSegunda linea');
    expect(wordsToVtt(words)).toContain('WEBVTT');
    expect(wordsToVtt(words)).toContain('00:00:00.200 --> 00:00:01.000\nHola mundo');
  });

  it('downmixes stereo and resamples 48kHz to 16kHz mono', () => {
    const left = new Float32Array(480).fill(0.5);
    const right = new Float32Array(480).fill(0.1);
    const out = downmixAndResampleTo16k([left, right], 48_000);
    expect(out.length).toBe(160);
    expect(out[0]).toBeCloseTo(0.3, 4);
  });

  it('resolves output filename and mimeType', () => {
    expect(resolveTranscriptOutput('clip.mp4', { language: 'es', format: 'srt' })).toEqual({
      language: 'es',
      format: 'srt',
      outName: 'clip.srt',
      mimeType: 'application/x-subrip',
    });
  });
});
