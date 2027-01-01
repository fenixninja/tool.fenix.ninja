import { describe, expect, it } from 'vitest';
import { applyLiveEvents, encodePcm16kWav } from './logic';

describe('live-transcribe logic', () => {
  it('handles partial (open + tail), replace, and commit events', () => {
    const s1 = applyLiveEvents({ committed: [], open: [], tail: [] }, [
      {
        type: 'partial',
        open: [{ text: 'Hola', start: 0.1 }],
        tail: [{ text: 'mun', start: 0.3 }],
      },
    ]);
    expect(s1.committed).toHaveLength(0);
    expect(s1.open).toHaveLength(1);
    expect(s1.tail).toHaveLength(1);

    const s2 = applyLiveEvents(s1, [
      { type: 'commit', words: [{ text: 'Hola', start: 0.1, end: 0.4 }] },
    ]);
    expect(s2.committed).toHaveLength(1);
    expect(s2.open).toHaveLength(0);
    expect(s2.tail).toHaveLength(0);

    const s3 = applyLiveEvents(s2, [
      { type: 'replace', words: [{ text: 'Hola mundo', start: 0.1, end: 0.8 }] },
    ]);
    expect(s3.committed).toHaveLength(1);
    expect(s3.committed[0]?.text).toBe('Hola mundo');
  });

  it('encodes 16kHz mono PCM chunks into a valid RIFF WAV blob', async () => {
    const wav = encodePcm16kWav([new Float32Array([0, 0.5, -0.5])]);
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + 6);
  });
});
