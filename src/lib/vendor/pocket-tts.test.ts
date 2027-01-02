import { describe, expect, it } from 'vitest';
import {
  encodeMonoWav,
  normalizeSpanishText,
  resampleToRateMono,
  tokenizeSentencePiece,
} from './pocket-tts';

describe('pocket-tts helpers', () => {
  it('tokenizes text using unigram Viterbi over SentencePiece vocab', () => {
    const vocab = new Map<string, { id: number; score: number }>([
      ['\u2581hola', { id: 10, score: -1.0 }],
      ['\u2581mundo', { id: 11, score: -1.2 }],
      ['h', { id: 2, score: -5.0 }],
      ['o', { id: 3, score: -5.0 }],
      ['l', { id: 4, score: -5.0 }],
      ['a', { id: 5, score: -5.0 }],
    ]);
    const ids = tokenizeSentencePiece('hola mundo', vocab, 0);
    expect(ids).toEqual([10, 11]);
  });

  it('resamples stereo 48kHz to mono 24kHz and encodes WAV', () => {
    const l = new Float32Array(480).fill(0.4);
    const r = new Float32Array(480).fill(0.2);
    const mono24k = resampleToRateMono([l, r], 48_000, 24_000);
    expect(mono24k.length).toBe(240);
    expect(mono24k[0]).toBeCloseTo(0.3, 4);

    const wav = encodeMonoWav(mono24k, 24_000);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + 240 * 2);
  });

  it('normalizes Spanish text with capitalization and terminal punctuation', () => {
    expect(normalizeSpanishText('  hola   mundo  ')).toBe('Hola mundo.');
    expect(normalizeSpanishText('¿cómo estás?')).toBe('¿cómo estás?');
  });
});
