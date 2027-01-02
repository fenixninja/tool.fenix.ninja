import * as ort from 'onnxruntime-web';
import { encodeMonoWav } from './pocket-tts';
import { getWavDurationSeconds } from './piper-tts';

const HF_BASE = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main';
const PIPER_WASM_BASE =
  'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const ONNX_WASM_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

export type PiperProVoiceMeta = {
  key: string;
  name: string;
  languageCode: string;
  languageName: string;
  quality: string;
  numSpeakers: number;
  speakerIdMap: Record<string, number>;
  onnxPath: string;
};

type PiperModelConfig = {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  speaker_id_map?: Record<string, number>;
};

type PhonemizeModule = {
  callMain: (args: string[]) => void;
};

type PhonemizeFactory = (opts: {
  print: (data: string) => void;
  printErr: (msg: string) => void;
  locateFile: (url: string) => string;
}) => Promise<PhonemizeModule>;

export type PiperProProgress = {
  stage: 'downloading' | 'synthesizing';
  fraction: number | null;
};

let phonemizeFactoryPromise: Promise<PhonemizeFactory> | null = null;
let loadedVoiceCache: {
  voiceId: string;
  session: ort.InferenceSession;
  config: PiperModelConfig;
} | null = null;

export function chunkPiperText(text: string, maxLength = 400): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLength) return [trimmed];
  const sentences = trimmed.match(/[^.!?…\n]+[.!?…]*\s*/g) ?? [trimmed];
  const chunks: string[] = [];
  let current = '';
  const pushCurrent = () => {
    const c = current.trim();
    if (c) chunks.push(c);
    current = '';
  };
  for (const sentence of sentences) {
    if ((current + sentence).length > maxLength) pushCurrent();
    if (sentence.length > maxLength) {
      let piece = '';
      for (const word of sentence.split(/\s+/)) {
        if (`${piece} ${word}`.trim().length > maxLength) {
          const p = piece.trim();
          if (p) chunks.push(p);
          piece = word;
        } else {
          piece = piece ? `${piece} ${word}` : word;
        }
      }
      current = piece;
    } else {
      current += sentence;
    }
  }
  pushCurrent();
  return chunks;
}

export async function listAllPiperVoices(): Promise<PiperProVoiceMeta[]> {
  const { voices, PATH_MAP } = await import('@mintplex-labs/piper-tts-web');
  const raw = await voices();
  const mapped: PiperProVoiceMeta[] = [];
  for (const v of raw) {
    const onnxPath = (PATH_MAP as Record<string, string>)[v.key];
    if (!onnxPath) continue;
    mapped.push({
      key: v.key,
      name: v.name,
      languageCode: v.language.code,
      languageName: v.language.name_english,
      quality: v.quality,
      numSpeakers: v.num_speakers,
      speakerIdMap: v.speaker_id_map ?? {},
      onnxPath,
    });
  }
  mapped.sort((a, b) => {
    const aEs = a.languageCode.startsWith('es_') ? 0 : 1;
    const bEs = b.languageCode.startsWith('es_') ? 0 : 1;
    if (aEs !== bEs) return aEs - bEs;
    return a.key.localeCompare(b.key);
  });
  return mapped;
}

async function getPhonemizeFactory(): Promise<PhonemizeFactory> {
  if (!phonemizeFactoryPromise) {
    phonemizeFactoryPromise = (async () => {
      const res = await fetch(`${PIPER_WASM_BASE}.js`);
      if (!res.ok) throw new Error(`Failed to fetch piper_phonemize (${res.status})`);
      const src = await res.text();
      const moduleBlob = new Blob([`${src}\nexport default createPiperPhonemize;\n`], {
        type: 'text/javascript',
      });
      const blobUrl = URL.createObjectURL(moduleBlob);
      try {
        const mod = (await import(/* webpackIgnore: true */ blobUrl)) as {
          default: PhonemizeFactory;
        };
        return mod.default;
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    })();
  }
  return phonemizeFactoryPromise;
}

async function readPiperOpfs(filename: string): Promise<ArrayBuffer | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('piper', { create: true });
    const handle = await dir.getFileHandle(filename);
    const file = await handle.getFile();
    return await file.arrayBuffer();
  } catch {
    return null;
  }
}

async function writePiperOpfs(filename: string, buf: ArrayBuffer): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('piper', { create: true });
    const handle = await dir.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    await writable.write(buf);
    await writable.close();
  } catch {
    // OPFS may be unavailable in private browsing; ignore and keep in-memory cache.
  }
}

async function fetchWithProgress(
  url: string,
  onProgress?: (fraction: number | null) => void,
): Promise<ArrayBuffer> {
  const filename = url.split('/').at(-1) ?? '';
  if (filename) {
    const cached = await readPiperOpfs(filename);
    if (cached) return cached;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch Piper asset (${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length') ?? 0);
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    if (filename) await writePiperOpfs(filename, buf);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(Math.min(1, loaded / total));
    }
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  if (filename) await writePiperOpfs(filename, out.buffer);
  return out.buffer;
}

async function getPiperProSession(
  voiceId: string,
  onnxPath: string,
  onProgress?: (p: PiperProProgress) => void,
): Promise<{ session: ort.InferenceSession; config: PiperModelConfig }> {
  if (loadedVoiceCache && loadedVoiceCache.voiceId === voiceId) {
    return { session: loadedVoiceCache.session, config: loadedVoiceCache.config };
  }
  ort.env.wasm.wasmPaths = ONNX_WASM_BASE;
  const configUrl = `${HF_BASE}/${onnxPath}.json`;
  const modelUrl = `${HF_BASE}/${onnxPath}`;
  const [configBuf, modelBuf] = await Promise.all([
    fetchWithProgress(configUrl),
    fetchWithProgress(modelUrl, (fraction) => onProgress?.({ stage: 'downloading', fraction })),
  ]);
  const config = JSON.parse(new TextDecoder().decode(configBuf)) as PiperModelConfig;
  const session = await ort.InferenceSession.create(modelBuf, { executionProviders: ['wasm'] });
  loadedVoiceCache = { voiceId, session, config };
  return { session, config };
}

async function phonemizeChunk(
  factory: PhonemizeFactory,
  espeakVoice: string,
  text: string,
): Promise<number[]> {
  return new Promise<number[]>((resolve, reject) => {
    factory({
      print: (data) => {
        try {
          const parsed = JSON.parse(data) as { phoneme_ids: number[] };
          resolve(parsed.phoneme_ids);
        } catch (err) {
          reject(err);
        }
      },
      printErr: (msg) => {
        reject(new Error(msg));
      },
      locateFile: (url) => {
        if (url.endsWith('.wasm')) return `${PIPER_WASM_BASE}.wasm`;
        if (url.endsWith('.data')) return `${PIPER_WASM_BASE}.data`;
        return url;
      },
    })
      .then((mod) => {
        mod.callMain([
          '-l',
          espeakVoice,
          '--input',
          JSON.stringify([{ text: text.trim() }]),
          '--espeak_data',
          '/espeak-ng-data',
        ]);
      })
      .catch(reject);
  });
}

export async function synthesizePiperProSpeech(
  text: string,
  options: {
    voiceId: string;
    onnxPath: string;
    speakerId?: number;
    lengthScale?: number;
    noiseScale?: number;
    noiseW?: number;
    onProgress?: (progress: PiperProProgress) => void;
  },
): Promise<{ wavBlob: Blob; durationSeconds: number }> {
  const chunks = chunkPiperText(text);
  if (chunks.length === 0) throw new Error('Enter text to synthesize.');

  options.onProgress?.({ stage: 'downloading', fraction: null });
  const [{ session, config }, factory] = await Promise.all([
    getPiperProSession(options.voiceId, options.onnxPath, options.onProgress),
    getPhonemizeFactory(),
  ]);

  const noiseScale = options.noiseScale ?? config.inference.noise_scale ?? 0.667;
  const lengthScale = options.lengthScale ?? config.inference.length_scale ?? 1.0;
  const noiseW = options.noiseW ?? config.inference.noise_w ?? 0.8;
  const speakerId = options.speakerId ?? 0;
  const hasSpeakers = Object.keys(config.speaker_id_map ?? {}).length > 0;

  const pcms: Float32Array[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    options.onProgress?.({
      stage: 'synthesizing',
      fraction: chunks.length > 1 ? i / chunks.length : null,
    });
    const phonemeIds = await phonemizeChunk(factory, config.espeak.voice, chunks[i]!);
    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor('int64', BigInt64Array.from(phonemeIds.map(BigInt)), [
        1,
        phonemeIds.length,
      ]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(phonemeIds.length)]), [1]),
      scales: new ort.Tensor('float32', new Float32Array([noiseScale, lengthScale, noiseW]), [3]),
    };
    if (hasSpeakers) {
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(speakerId)]), [1]);
    }
    const out = await session.run(feeds);
    const firstKey = session.outputNames[0]!;
    pcms.push(new Float32Array(out[firstKey]!.data as Float32Array));
  }

  const totalLen = pcms.reduce((sum, p) => sum + p.length, 0);
  const merged = new Float32Array(totalLen);
  let pos = 0;
  for (const p of pcms) {
    merged.set(p, pos);
    pos += p.length;
  }

  const wavBlob = encodeMonoWav(merged, config.audio.sample_rate);
  const durationSeconds = await getWavDurationSeconds(wavBlob);
  return { wavBlob, durationSeconds };
}
