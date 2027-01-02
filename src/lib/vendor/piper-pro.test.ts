import { describe, expect, it } from 'vitest';
import { chunkPiperText } from './piper-pro';

describe('piper-pro helpers', () => {
  it('returns empty array for blank text', () => {
    expect(chunkPiperText('   ')).toEqual([]);
  });

  it('splits long text into chunks within maxLength', () => {
    const sentence = 'Esta es una frase de prueba bastante clara.';
    const long = Array.from({ length: 12 }, () => sentence).join(' ');
    const chunks = chunkPiperText(long, 150);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(150);
    }
  });
});
