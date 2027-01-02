import type { Progress, VoiceId } from '@mintplex-labs/piper-tts-web';

export const DEFAULT_PIPER_VOICE: VoiceId = 'es_ES-davefx-medium';

export const PIPER_VOICE_IDS: readonly VoiceId[] = [
  'es_ES-davefx-medium',
  'es_ES-sharvard-medium',
  'es_ES-carlfm-x_low',
  'es_MX-ald-medium',
  'es_MX-claude-high',
  'ca_ES-upc_ona-medium',
  'en_US-amy-medium',
  'en_US-lessac-medium',
  'en_GB-alba-medium',
  'fr_FR-siwis-medium',
  'de_DE-thorsten-medium',
  'it_IT-riccardo-x_low',
  'pt_PT-tugão-medium',
];

export type PiperProgress = {
  stage: 'downloading' | 'synthesizing';
  fraction: number | null;
};

/**
 * Reads the RIFF/WAVE header of a PCM WAV blob to compute duration in seconds.
 */
export async function getWavDurationSeconds(blob: Blob): Promise<number> {
  if (blob.size <= 44) return 0;
  const header = await blob.slice(0, 44).arrayBuffer();
  const view = new DataView(header);
  const byteRate = view.getUint32(28, true);
  if (byteRate <= 0) return 0;
  const dataSize = Math.max(0, blob.size - 44);
  return dataSize / byteRate;
}

/**
 * Synthesizes speech in the browser using Piper VITS ONNX models.
 * Voice models are downloaded on first use and cached in OPFS.
 */
export async function synthesizePiperSpeech(
  text: string,
  options?: {
    voiceId?: VoiceId;
    onProgress?: (progress: PiperProgress) => void;
  },
): Promise<{ wavBlob: Blob; durationSeconds: number }> {
  const clean = text.trim();
  if (!clean) throw new Error('Enter text to synthesize.');

  const { TtsSession, INFERENCE_PROGRESS_URL } = await import('@mintplex-labs/piper-tts-web');
  const voiceId = options?.voiceId ?? DEFAULT_PIPER_VOICE;

  options?.onProgress?.({ stage: 'synthesizing', fraction: null });

  if (TtsSession._instance && TtsSession._instance.voiceId !== voiceId) {
    TtsSession._instance = null;
  }

  const session = await TtsSession.create({
    voiceId,
    wasmPaths: {
      ...TtsSession.WASM_LOCATIONS,
      onnxWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
    },
    progress: (p: Progress) => {
      if (p.url === INFERENCE_PROGRESS_URL) {
        options?.onProgress?.({ stage: 'synthesizing', fraction: null });
        return;
      }
      const fraction = p.total > 0 ? Math.min(1, Math.max(0, p.loaded / p.total)) : null;
      options?.onProgress?.({ stage: 'downloading', fraction });
    },
  });

  const wavBlob = await session.predict(clean);

  const durationSeconds = await getWavDurationSeconds(wavBlob);
  return { wavBlob, durationSeconds };
}
