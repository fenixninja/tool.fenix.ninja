import * as ort from 'onnxruntime-web';

const POCKET_TTS_BASE_URL =
  'https://huggingface.co/prasadvittaldev/pocket-tts-spanish-onnx-int4/resolve/main';
const KYUTAI_VOICES_BASE_URL = 'https://huggingface.co/kyutai/tts-voices/resolve/main';
const CACHE_NAME = 'pocket-tts-es-v1';

export type PresetVoiceId = 'alba' | 'azelma' | 'vera' | 'andrea' | 'enrique' | 'charles';

const VOICE_WAV_URLS: Partial<Record<PresetVoiceId, string>> = {
  azelma: `${POCKET_TTS_BASE_URL}/sample_azelma.wav`,
  vera: `${POCKET_TTS_BASE_URL}/sample_vera.wav`,
  charles: `${POCKET_TTS_BASE_URL}/sample_charles.wav`,
  andrea: `${KYUTAI_VOICES_BASE_URL}/voice-donations/Andrea_(Spanish)_enhanced.wav`,
  enrique: `${KYUTAI_VOICES_BASE_URL}/voice-donations/Enrique_(Spanish)_enhanced.wav`,
};

export type PocketTtsStage = 'loading' | 'encoding-voice' | 'synthesizing';

export type PocketTtsProgress = {
  stage: PocketTtsStage;
  fraction: number | null;
  loadedAssets?: number;
  totalAssets?: number;
  secondsGenerated?: number;
};

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

type StateManifestEntry = {
  dtype: 'float32' | 'int64' | 'bool';
  fill: 'nan' | 'zeros' | 'ones' | 'empty';
  index: number;
  input_name: string;
  key: string;
  module: string;
  output_name: string;
  path: string;
  shape: number[];
};

type BundleManifest = {
  bos_before_voice_file: string;
  conditioning_dim: number;
  frame_rate: number;
  insert_bos_before_voice: boolean;
  latent_dim: number;
  max_token_per_chunk: number;
  sample_rate: number;
  samples_per_frame: number;
  tokenizer_file: string;
  flow_lm_state_manifest: StateManifestEntry[];
  mimi_state_manifest: StateManifestEntry[];
};

type SentencePieceToken = {
  piece: string;
  score: number;
  type: number;
};

type SafeTensorEntry = {
  dtype: string;
  shape: number[];
  data_offsets: [number, number];
};

type LoadedEngine = {
  bundle: BundleManifest;
  vocab: Map<string, { id: number; score: number }>;
  unkId: number;
  bosVoice: Float32Array;
  textCond: ort.InferenceSession;
  flowMain: ort.InferenceSession;
  flowHead: ort.InferenceSession;
  mimiDec: ort.InferenceSession;
};

let enginePromise: Promise<LoadedEngine> | null = null;
let mimiEncPromise: Promise<ort.InferenceSession> | null = null;
const voiceStateCache = new Map<string, Map<string, ort.Tensor>>();

async function fetchCachedUrl(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const cache =
    typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => null) : null;
  if (cache) {
    const hit = await cache.match(url);
    if (hit) return hit.arrayBuffer();
  }
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Failed to fetch model asset (${res.status}): ${url}`);
  const buf = await res.arrayBuffer();
  if (cache) {
    await cache.put(url, new Response(buf.slice(0))).catch(() => {});
  }
  return buf;
}

async function fetchCachedBytes(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  return fetchCachedUrl(`${POCKET_TTS_BASE_URL}/${path}`, signal);
}

function parseNpyFloat32(buf: ArrayBuffer): Float32Array {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  const major = bytes[6] ?? 1;
  const headerLen = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const dataOffset = (major === 1 ? 10 : 12) + headerLen;
  return new Float32Array(buf.slice(dataOffset));
}

function parseSafeTensors(
  buf: ArrayBuffer,
): Map<string, { dtype: string; shape: number[]; bytes: Uint8Array }> {
  const view = new DataView(buf);
  const headerLen = Number(view.getBigUint64(0, true));
  const headerText = new TextDecoder().decode(new Uint8Array(buf, 8, headerLen));
  const header = JSON.parse(headerText) as Record<string, SafeTensorEntry>;
  const dataStart = 8 + headerLen;
  const out = new Map<string, { dtype: string; shape: number[]; bytes: Uint8Array }>();
  for (const [key, meta] of Object.entries(header)) {
    if (key === '__metadata__') continue;
    const [start, end] = meta.data_offsets;
    out.set(key, {
      dtype: meta.dtype,
      shape: meta.shape,
      bytes: new Uint8Array(buf, dataStart + start, end - start),
    });
  }
  return out;
}

function parseSentencePieceModel(buf: ArrayBuffer): {
  vocab: Map<string, { id: number; score: number }>;
  unkId: number;
} {
  const bytes = new Uint8Array(buf);
  let pos = 0;
  const readVarint = (): number => {
    let val = 0;
    let shift = 0;
    while (pos < bytes.length) {
      const b = bytes[pos++]!;
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return val >>> 0;
  };
  const skipField = (wireType: number) => {
    if (wireType === 0) readVarint();
    else if (wireType === 1) pos += 8;
    else if (wireType === 2) pos += readVarint();
    else if (wireType === 5) pos += 4;
  };

  const pieces: SentencePieceToken[] = [];
  while (pos < bytes.length) {
    const tag = readVarint();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1 && wire === 2) {
      const len = readVarint();
      const end = pos + len;
      let piece = '';
      let score = 0;
      let type = 1;
      while (pos < end) {
        const subTag = readVarint();
        const subField = subTag >>> 3;
        const subWire = subTag & 7;
        if (subField === 1 && subWire === 2) {
          const slen = readVarint();
          piece = new TextDecoder().decode(bytes.subarray(pos, pos + slen));
          pos += slen;
        } else if (subField === 2 && subWire === 5) {
          score = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getFloat32(0, true);
          pos += 4;
        } else if (subField === 3 && subWire === 0) {
          type = readVarint();
        } else {
          skipField(subWire);
        }
      }
      pieces.push({ piece, score, type });
    } else {
      skipField(wire);
    }
  }

  const vocab = new Map<string, { id: number; score: number }>();
  let unkId = 0;
  pieces.forEach((p, id) => {
    vocab.set(p.piece, { id, score: p.score });
    if (p.type === 2) unkId = id;
  });
  return { vocab, unkId };
}

export function tokenizeSentencePiece(
  text: string,
  vocab: Map<string, { id: number; score: number }>,
  unkId: number,
): number[] {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (!normalized) return [];
  const input = `\u2581${normalized.replace(/ /g, '\u2581')}`;
  const chars = Array.from(input);
  const n = chars.length;
  const bestScore = new Array<number>(n + 1).fill(-Infinity);
  const bestPrev = new Array<number>(n + 1).fill(0);
  const bestId = new Array<number>(n + 1).fill(unkId);
  bestScore[0] = 0;

  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(bestScore[i])) continue;
    for (let j = i + 1; j <= Math.min(n, i + 24); j += 1) {
      const sub = chars.slice(i, j).join('');
      const hit = vocab.get(sub);
      if (hit) {
        const candidate = bestScore[i]! + hit.score;
        if (candidate > bestScore[j]!) {
          bestScore[j] = candidate;
          bestPrev[j] = i;
          bestId[j] = hit.id;
        }
      }
    }
    if (bestScore[i + 1] === -Infinity) {
      bestScore[i + 1] = bestScore[i]! - 100;
      bestPrev[i + 1] = i;
      bestId[i + 1] = unkId;
    }
  }

  const ids: number[] = [];
  let cur = n;
  while (cur > 0) {
    ids.push(bestId[cur]!);
    cur = bestPrev[cur]!;
  }
  ids.reverse();
  return ids;
}

function createInitialState(manifest: StateManifestEntry[]): Map<string, ort.Tensor> {
  const state = new Map<string, ort.Tensor>();
  for (const entry of manifest) {
    const size = entry.shape.reduce((a, b) => a * b, 1);
    if (entry.dtype === 'int64') {
      const arr = new BigInt64Array(size);
      state.set(entry.input_name, new ort.Tensor('int64', arr, entry.shape));
    } else if (entry.dtype === 'bool') {
      const arr = new Uint8Array(size);
      if (entry.fill === 'ones') arr.fill(1);
      state.set(entry.input_name, new ort.Tensor('bool', arr, entry.shape));
    } else {
      const arr = new Float32Array(size);
      if (entry.fill === 'nan') arr.fill(Number.NaN);
      state.set(entry.input_name, new ort.Tensor('float32', arr, entry.shape));
    }
  }
  return state;
}

function cloneStateMap(src: Map<string, ort.Tensor>): Map<string, ort.Tensor> {
  const out = new Map<string, ort.Tensor>();
  for (const [k, t] of src.entries()) {
    const ctor = t.data.constructor as { new (arr: ArrayLike<number | bigint>): typeof t.data };
    const copy = new ctor(t.data as ArrayLike<number | bigint>);
    out.set(k, new ort.Tensor(t.type, copy, [...t.dims]));
  }
  return out;
}

async function getEngine(
  signal?: AbortSignal,
  onProgress?: (progress: PocketTtsProgress) => void,
): Promise<LoadedEngine> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const totalSteps = 7;
      let done = 0;
      const bump = () => {
        done += 1;
        onProgress?.({
          stage: 'loading',
          fraction: Math.min(1, done / totalSteps),
          loadedAssets: done,
          totalAssets: totalSteps,
        });
      };
      onProgress?.({ stage: 'loading', fraction: 0, loadedAssets: 0, totalAssets: totalSteps });
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
      const bundleBuf = await fetchCachedBytes('bundle.json', signal);
      const bundle = JSON.parse(new TextDecoder().decode(bundleBuf)) as BundleManifest;
      bump();

      const track = async (path: string) => {
        const res = await fetchCachedBytes(path, signal);
        bump();
        return res;
      };

      const [tokBuf, bosBuf, tcBuf, fmBuf, fhBuf, mdBuf] = await Promise.all([
        track(bundle.tokenizer_file),
        track(bundle.bos_before_voice_file),
        track('text_conditioner.onnx'),
        track('flow_lm_main_int4.onnx'),
        track('flow_lm_flow_int8.onnx'),
        track('mimi_decoder_int8.onnx'),
      ]);

      const { vocab, unkId } = parseSentencePieceModel(tokBuf);
      const bosVoice = parseNpyFloat32(bosBuf);
      const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'] };
      const [textCond, flowMain, flowHead, mimiDec] = await Promise.all([
        ort.InferenceSession.create(tcBuf, opts),
        ort.InferenceSession.create(fmBuf, opts),
        ort.InferenceSession.create(fhBuf, opts),
        ort.InferenceSession.create(mdBuf, opts),
      ]);

      return { bundle, vocab, unkId, bosVoice, textCond, flowMain, flowHead, mimiDec };
    })();
  }
  return enginePromise;
}

async function getMimiEncoder(signal?: AbortSignal): Promise<ort.InferenceSession> {
  if (!mimiEncPromise) {
    mimiEncPromise = (async () => {
      const buf = await fetchCachedBytes('mimi_encoder_int8.onnx', signal);
      return ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
    })();
  }
  return mimiEncPromise;
}

async function loadPresetVoiceState(
  engine: LoadedEngine,
  voiceName: PresetVoiceId,
  signal?: AbortSignal,
  onProgress?: (progress: PocketTtsProgress) => void,
): Promise<Map<string, ort.Tensor>> {
  const cached = voiceStateCache.get(voiceName);
  if (cached) return cloneStateMap(cached);

  const wavUrl = VOICE_WAV_URLS[voiceName];
  if (wavUrl) {
    onProgress?.({ stage: 'encoding-voice', fraction: null });
    await yieldToUi();
    const wavBuf = await fetchCachedUrl(wavUrl, signal);
    const { decodeAudio } = await import('@/engines/audio-buffer');
    const file = new File([wavBuf], `${voiceName}.wav`, { type: 'audio/wav' });
    const decoded = await decodeAudio(file, { signal });
    const audio24k = resampleToRateMono(decoded.channels, decoded.sampleRate, 24_000);
    const cloned = await cloneVoiceStateFromAudio(engine, audio24k, signal);
    voiceStateCache.set(voiceName, cloneStateMap(cloned));
    return cloned;
  }

  const buf = await fetchCachedBytes(`voices/${voiceName}.safetensors`, signal);
  const tensors = parseSafeTensors(buf);
  const state = createInitialState(engine.bundle.flow_lm_state_manifest);

  for (const entry of engine.bundle.flow_lm_state_manifest) {
    const raw =
      tensors.get(entry.path) ??
      tensors.get(entry.input_name) ??
      tensors.get(`${entry.module}/${entry.key}`);
    if (!raw) continue;
    if (entry.key === 'cache' && entry.shape.length === 5 && raw.shape.length === 5) {
      const targetLen = entry.shape[2]!;
      const srcLen = raw.shape[2]!;
      const inner = (entry.shape[3] ?? 16) * (entry.shape[4] ?? 64);
      const srcData = new Float32Array(raw.bytes.slice().buffer);
      const dstData = new Float32Array(entry.shape.reduce((a, b) => a * b, 1)).fill(Number.NaN);
      const copyLen = Math.min(srcLen, targetLen) * inner;
      for (let d0 = 0; d0 < (entry.shape[0] ?? 2); d0 += 1) {
        const srcOff = d0 * srcLen * inner;
        const dstOff = d0 * targetLen * inner;
        dstData.set(srcData.subarray(srcOff, srcOff + copyLen), dstOff);
      }
      state.set(entry.input_name, new ort.Tensor('float32', dstData, [...entry.shape]));
      const stepEntry = engine.bundle.flow_lm_state_manifest.find(
        (e) => e.module === entry.module && e.key === 'step',
      );
      if (stepEntry) {
        state.set(
          stepEntry.input_name,
          new ort.Tensor('int64', new BigInt64Array([BigInt(srcLen)]), [...stepEntry.shape]),
        );
      }
    } else if (entry.dtype === 'int64') {
      const copied = new BigInt64Array(raw.bytes.slice().buffer);
      state.set(entry.input_name, new ort.Tensor('int64', copied, raw.shape));
    } else {
      const copied = new Float32Array(raw.bytes.slice().buffer);
      state.set(entry.input_name, new ort.Tensor('float32', copied, raw.shape));
    }
  }

  voiceStateCache.set(voiceName, cloneStateMap(state));
  return state;
}

export function resampleToRateMono(
  channels: readonly Float32Array[],
  srcRate: number,
  targetRate: number,
): Float32Array {
  const first = channels[0];
  if (!first || first.length === 0) return new Float32Array(0);
  const length = first.length;
  const mono = new Float32Array(length);
  if (channels.length === 1) {
    mono.set(first);
  } else {
    for (let i = 0; i < length; i += 1) {
      let sum = 0;
      for (let c = 0; c < channels.length; c += 1) sum += channels[c]?.[i] ?? 0;
      mono[i] = sum / channels.length;
    }
  }
  if (srcRate === targetRate) return mono;
  const ratio = srcRate / targetRate;
  const outLen = Math.max(1, Math.round(length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

async function cloneVoiceStateFromAudio(
  engine: LoadedEngine,
  audio24k: Float32Array,
  signal?: AbortSignal,
): Promise<Map<string, ort.Tensor>> {
  const encoder = await getMimiEncoder(signal);
  const encInputName = encoder.inputNames[0] ?? 'audio';
  const encOut = await encoder.run({
    [encInputName]: new ort.Tensor('float32', audio24k, [1, 1, audio24k.length]),
  });
  const firstKey = encoder.outputNames[0]!;
  const voiceEmb = encOut[firstKey]!;

  const state = createInitialState(engine.bundle.flow_lm_state_manifest);
  const seqName = engine.flowMain.inputNames[0] ?? 'sequence';
  const textName = engine.flowMain.inputNames[1] ?? 'text_embeddings';
  let combinedVoice = voiceEmb;
  if (
    engine.bundle.insert_bos_before_voice &&
    engine.bosVoice.length === engine.bundle.conditioning_dim
  ) {
    const voiceData = voiceEmb.data as Float32Array;
    const voiceFrames = voiceEmb.dims[1] ?? 0;
    const merged = new Float32Array(engine.bosVoice.length + voiceData.length);
    merged.set(engine.bosVoice, 0);
    merged.set(voiceData, engine.bosVoice.length);
    combinedVoice = new ort.Tensor('float32', merged, [
      1,
      1 + voiceFrames,
      engine.bundle.conditioning_dim,
    ]);
  }
  const feeds: Record<string, ort.Tensor> = {
    [seqName]: new ort.Tensor('float32', new Float32Array(0), [1, 0, engine.bundle.latent_dim]),
    [textName]: combinedVoice,
  };
  for (const [k, v] of state.entries()) feeds[k] = v;
  const res = await engine.flowMain.run(feeds);
  for (const entry of engine.bundle.flow_lm_state_manifest) {
    const updated = res[entry.output_name];
    if (updated) state.set(entry.input_name, updated);
  }
  return state;
}

function sampleGaussian(length: number, std: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 2) {
    const u1 = Math.max(1e-7, Math.random());
    const u2 = Math.random();
    const mag = std * Math.sqrt(-2 * Math.log(u1));
    const z0 = mag * Math.cos(2 * Math.PI * u2);
    const z1 = mag * Math.sin(2 * Math.PI * u2);
    out[i] = z0;
    if (i + 1 < length) out[i + 1] = z1;
  }
  return out;
}

export function encodeMonoWav(samples: Float32Array, sampleRate: number): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let off = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    off += 2;
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export function normalizeSpanishText(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';
  const capitalized = collapsed.charAt(0).toUpperCase() + collapsed.slice(1);
  return /[.!?…]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

export async function synthesizeSpanishSpeech(
  text: string,
  options?: {
    voice?: PresetVoiceId;
    referenceAudio24k?: Float32Array;
    temperature?: number;
    eosThreshold?: number;
    lsdSteps?: number;
    maxSeconds?: number;
    signal?: AbortSignal;
    onProgress?: (progress: PocketTtsProgress) => void;
  },
): Promise<{ wavBlob: Blob; sampleRate: number; durationSeconds: number }> {
  const clean = normalizeSpanishText(text);
  if (!clean) throw new Error('Enter text to synthesize.');
  options?.signal?.throwIfAborted();

  const engine = await getEngine(options?.signal, options?.onProgress);
  let baseVoiceState: Map<string, ort.Tensor>;
  if (options?.referenceAudio24k && options.referenceAudio24k.length > 0) {
    options.onProgress?.({ stage: 'encoding-voice', fraction: null });
    await yieldToUi();
    baseVoiceState = await cloneVoiceStateFromAudio(
      engine,
      options.referenceAudio24k,
      options.signal,
    );
  } else {
    baseVoiceState = await loadPresetVoiceState(
      engine,
      options?.voice ?? 'andrea',
      options?.signal,
      options?.onProgress,
    );
  }

  options?.onProgress?.({ stage: 'synthesizing', fraction: 0, secondsGenerated: 0 });
  await yieldToUi();
  const flowState = cloneStateMap(baseVoiceState);
  const mimiState = createInitialState(engine.bundle.mimi_state_manifest);

  const ids = tokenizeSentencePiece(clean, engine.vocab, engine.unkId);
  if (ids.length === 0) throw new Error('Could not tokenize input text.');

  const tcInput = engine.textCond.inputNames[0] ?? 'token_ids';
  const tcOut = await engine.textCond.run({
    [tcInput]: new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [
      1,
      ids.length,
    ]),
  });
  const textEmbeddings = tcOut[engine.textCond.outputNames[0]!]!;

  const seqName = engine.flowMain.inputNames[0] ?? 'sequence';
  const textName = engine.flowMain.inputNames[1] ?? 'text_embeddings';

  // Conditioning pass with text embeddings
  const condFeeds: Record<string, ort.Tensor> = {
    [seqName]: new ort.Tensor('float32', new Float32Array(0), [1, 0, engine.bundle.latent_dim]),
    [textName]: textEmbeddings,
  };
  for (const [k, v] of flowState.entries()) condFeeds[k] = v;
  const condRes = await engine.flowMain.run(condFeeds);
  for (const entry of engine.bundle.flow_lm_state_manifest) {
    const updated = condRes[entry.output_name];
    if (updated) flowState.set(entry.input_name, updated);
  }

  const audioChunks: Float32Array[] = [];
  const latentDim = engine.bundle.latent_dim;
  const temp = options?.temperature ?? 0.4;
  const eosThreshold = options?.eosThreshold ?? -0.8;
  const lsdSteps = Math.max(1, Math.min(8, Math.round(options?.lsdSteps ?? 2)));
  const maxSeconds = Math.max(4, Math.min(30, options?.maxSeconds ?? 20));
  let currentLatent: Float32Array = new Float32Array(latentDim).fill(Number.NaN);
  const maxFrames = Math.min(
    Math.round(maxSeconds * engine.bundle.frame_rate),
    Math.max(40, ids.length * 8),
  );
  let eosFrame: number | null = null;

  for (let frame = 0; frame < maxFrames; frame += 1) {
    options?.signal?.throwIfAborted();
    const stepFeeds: Record<string, ort.Tensor> = {
      [seqName]: new ort.Tensor('float32', currentLatent, [1, 1, latentDim]),
      [textName]: new ort.Tensor('float32', new Float32Array(0), [
        1,
        0,
        engine.bundle.conditioning_dim,
      ]),
    };
    for (const [k, v] of flowState.entries()) stepFeeds[k] = v;
    const stepRes = await engine.flowMain.run(stepFeeds);
    for (const entry of engine.bundle.flow_lm_state_manifest) {
      const updated = stepRes[entry.output_name];
      if (updated) flowState.set(entry.input_name, updated);
    }

    const conditioning = stepRes[engine.flowMain.outputNames[0]!]!;
    const eosTensor = stepRes[engine.flowMain.outputNames[1]!];
    const eosVal = eosTensor ? Number((eosTensor.data as Float32Array)[0] ?? -10) : -10;
    if (frame > 4 && eosVal > eosThreshold && eosFrame === null) {
      eosFrame = frame;
    }
    if (eosFrame !== null && frame >= eosFrame + 3) break;

    const current = sampleGaussian(latentDim, Math.sqrt(temp));
    for (let step = 0; step < lsdSteps; step += 1) {
      const sVal = step / lsdSteps;
      const tVal = (step + 1) / lsdSteps;
      const flowFeeds: Record<string, ort.Tensor> = {
        [engine.flowHead.inputNames[0] ?? 'c']: conditioning,
        [engine.flowHead.inputNames[1] ?? 's']: new ort.Tensor(
          'float32',
          new Float32Array([sVal]),
          [1, 1],
        ),
        [engine.flowHead.inputNames[2] ?? 't']: new ort.Tensor(
          'float32',
          new Float32Array([tVal]),
          [1, 1],
        ),
        [engine.flowHead.inputNames[3] ?? 'x']: new ort.Tensor('float32', current, [1, latentDim]),
      };
      const flowRes = await engine.flowHead.run(flowFeeds);
      const flowDir = flowRes[engine.flowHead.outputNames[0]!]!.data as Float32Array;
      for (let i = 0; i < latentDim; i += 1) {
        current[i] = (current[i] ?? 0) + (flowDir[i] ?? 0) / lsdSteps;
      }
    }
    currentLatent = current;

    const mimiFeeds: Record<string, ort.Tensor> = {
      [engine.mimiDec.inputNames[0] ?? 'latent']: new ort.Tensor('float32', currentLatent, [
        1,
        1,
        latentDim,
      ]),
    };
    for (const [k, v] of mimiState.entries()) mimiFeeds[k] = v;
    const mimiRes = await engine.mimiDec.run(mimiFeeds);
    for (const entry of engine.bundle.mimi_state_manifest) {
      const updated = mimiRes[entry.output_name];
      if (updated) mimiState.set(entry.input_name, updated);
    }
    const pcmOut = mimiRes[engine.mimiDec.outputNames[0]!]!;
    audioChunks.push(new Float32Array(pcmOut.data as Float32Array));
    const sec = ((frame + 1) * engine.bundle.samples_per_frame) / engine.bundle.sample_rate;
    options?.onProgress?.({
      stage: 'synthesizing',
      fraction: Math.min(0.99, (frame + 1) / maxFrames),
      secondsGenerated: sec,
    });
    await yieldToUi();
  }

  const totalSamples = audioChunks.reduce((sum, c) => sum + c.length, 0);
  const fullPcm = new Float32Array(totalSamples);
  let pos = 0;
  for (const c of audioChunks) {
    fullPcm.set(c, pos);
    pos += c.length;
  }
  const wavBlob = encodeMonoWav(fullPcm, engine.bundle.sample_rate);
  return {
    wavBlob,
    sampleRate: engine.bundle.sample_rate,
    durationSeconds: totalSamples / engine.bundle.sample_rate,
  };
}
