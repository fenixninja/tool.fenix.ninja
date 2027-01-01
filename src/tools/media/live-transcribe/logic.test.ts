import { describe, expect, it } from 'vitest';
import { applyLiveEvents, encodePcm16kWav } from './logic';

describe('live-transcribe logic', () => {
  it('commits finalized words and updates live hypothesis', () => {
    const s1 = applyLiveEvents({ committed: [], live: [] }, [
      { type: 'open', words: [{ text: 'hola', start: 0.1 }] },
    ]);
    expect(s1.committed).toHaveLength(0);
    expect(s1.live).toHaveLength(1);

    const s2 = applyLiveEvents(s1, [
      { type: 'commit', words: [{ text: 'Hola', start: 0.1, end: 0.4 }] },
    ]);
    expect(s2.committed).toHaveLength(1);
    expect(s2.live).toHaveLength(0);
  });

  it('encodes 16kHz mono PCM chunks into a valid RIFF WAV blob', async () => {
    const wav = encodePcm16kWav([new Float32Array([0, 0.5, -0.5])]);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + 6);
  });
});
