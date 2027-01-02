import { describe, expect, it } from 'vitest';
import { encodeMonoWav } from './pocket-tts';
import { DEFAULT_PIPER_VOICE, PIPER_VOICE_IDS, getWavDurationSeconds } from './piper-tts';

describe('piper-tts helpers', () => {
  it('includes the default Spanish Piper voice in the preset list', () => {
    expect(PIPER_VOICE_IDS.includes(DEFAULT_PIPER_VOICE)).toBe(true);
  });

  it('computes WAV duration accurately from RIFF header', async () => {
    const sampleRate = 22050;
    const samples = new Float32Array(sampleRate * 2); // 2 seconds
    const wav = encodeMonoWav(samples, sampleRate);
    const seconds = await getWavDurationSeconds(wav);
    expect(seconds).toBeCloseTo(2, 3);
  });
});
