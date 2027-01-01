import { code } from '@/lib/strings';

const TINYASR_WASM_URL = '/wasm/tinyasr.wasm';
const TINYASR_MODELS_JSON_URL =
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models.json';
const CACHE_NAME = 'tinyasr-models-v1';
const CHUNK_SAMPLES = 80_000;
const BEAM_SIZE = 4;

export type TinyAsrWord = {
  text: string;
  start: number;
  end?: number;
  join?: boolean;
};

export type TinyAsrSessionEvent = {
  type: string;
  words?: TinyAsrWord[];
  open?: TinyAsrWord[];
  tail?: TinyAsrWord[];
};

type ModelEntry = {
  languages: string[];
  model: string;
  version: number;
};

type TinyAsrExports = {
  memory: WebAssembly.Memory;
  tinyasr_alloc: (n: number) => number;
  tinyasr_dealloc: (p: number, n: number) => void;
  tinyasr_version: () => number;
  tinyasr_load: (
    modelPtr: number,
    modelLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errLen: number,
  ) => number;
  tinyasr_free?: (m: number) => void;
  tinyasr_file_new: (
    model: number,
    langPtr: number,
    beam: number,
    errPtr: number,
    errLen: number,
  ) => number;
  tinyasr_file_push: (f: number, pcmPtr: number, len: number) => void;
  tinyasr_file_next: (f: number) => number;
  tinyasr_file_finish: (f: number) => void;
  tinyasr_file_position: (f: number) => number;
  tinyasr_file_lang: (f: number) => number;
  tinyasr_file_free: (f: number) => void;
  tinyasr_clock: () => number;
  tinyasr_session_new: (
    model: number,
    langPtr: number,
    clock: number,
    beam: number,
    flags: number,
    errPtr: number,
    errLen: number,
  ) => number;
  tinyasr_session_push: (s: number, pcmPtr: number, len: number) => number;
  tinyasr_session_finish: (s: number) => number;
  tinyasr_session_free: (s: number) => void;
};

let cachedExportsPromise: Promise<TinyAsrExports> | null = null;
let cachedCatalogPromise: Promise<ModelEntry[]> | null = null;
const loadedModels = new Map<string, number>();

function readCString(mem: Uint8Array, ptr: number): string | null {
  if (!ptr) return null;
  let end = ptr;
  while (end < mem.length && mem[end] !== 0) end += 1;
  return new TextDecoder().decode(mem.subarray(ptr, end));
}

function allocBytes(ex: TinyAsrExports, bytes: Uint8Array): [number, number] {
  const ptr = ex.tinyasr_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer).set(bytes, ptr);
  return [ptr, bytes.length];
}

function allocCString(ex: TinyAsrExports, text: string): [number, number] {
  return allocBytes(ex, new TextEncoder().encode(`${text}\0`));
}

function freeAlloc(ex: TinyAsrExports, [ptr, len]: [number, number]) {
  ex.tinyasr_dealloc(ptr, len);
}

async function getExports(): Promise<TinyAsrExports> {
  if (!cachedExportsPromise) {
    cachedExportsPromise = (async () => {
      const res = await fetch(TINYASR_WASM_URL);
      if (!res.ok) throw new Error(`Failed to load TinyASR WASM (${res.status}).`);
      const bytes = await res.arrayBuffer();
      const imports = {
        env: {
          now: () => performance.now() / 1000,
          parallel_for: () => {
            throw new Error('Multi-threaded parallel_for is not used in single-thread WASM.');
          },
        },
      };
      const { instance } = await WebAssembly.instantiate(bytes, imports);
      return instance.exports as unknown as TinyAsrExports;
    })();
  }
  return cachedExportsPromise;
}

async function getCatalog(): Promise<ModelEntry[]> {
  if (!cachedCatalogPromise) {
    cachedCatalogPromise = (async () => {
      const res = await fetch(TINYASR_MODELS_JSON_URL);
      if (!res.ok) throw new Error(`Failed to fetch TinyASR model catalog (${res.status}).`);
      const data = (await res.json()) as unknown;
      if (!Array.isArray(data)) throw new Error('Invalid TinyASR models.json catalog.');
      return data as ModelEntry[];
    })();
  }
  return cachedCatalogPromise;
}

function resolveCatalog(entries: ModelEntry[], libVersion: number): Map<string, ModelEntry> {
  const best = new Map<string, ModelEntry>();
  for (const entry of entries) {
    if (entry.version > libVersion) continue;
    for (const rawCode of entry.languages) {
      const code = rawCode.toLowerCase();
      const prev = best.get(code);
      if (!prev || entry.version > prev.version) {
        best.set(code, entry);
      }
    }
  }
  return best;
}

async function gunzipBuffer(buf: ArrayBuffer): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support DecompressionStream("gzip").');
  }
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  const out = await new Response(stream).arrayBuffer();
  return new Uint8Array(out);
}

async function fetchModelBytes(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const cache =
    typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => null) : null;
  if (cache) {
    const hit = await cache.match(url);
    if (hit) {
      return new Uint8Array(await hit.arrayBuffer());
    }
  }

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Failed to download TinyASR model (${res.status}): ${url}`);
  const gz = await res.arrayBuffer();
  const unpacked = await gunzipBuffer(gz);
  if (cache) {
    const cacheCopy = new Uint8Array(unpacked.byteLength);
    cacheCopy.set(unpacked);
    await cache.put(url, new Response(cacheCopy.buffer)).catch(() => {});
  }
  return unpacked;
}

async function getLoadedModel(
  ex: TinyAsrExports,
  language: string,
  signal?: AbortSignal,
  onProgress?: (fraction: number | null, stage: 'loading' | 'transcribing') => void,
): Promise<number> {
  const langKey = language.toLowerCase();
  const existing = loadedModels.get(langKey);
  if (existing) return existing;

  onProgress?.(null, 'loading');
  const libVersion = ex.tinyasr_version();
  const catalog = await getCatalog();
  const resolved = resolveCatalog(catalog, libVersion);

  const vadEntry = resolved.get('silero-vad');
  const speechEntry = resolved.get(langKey) ?? resolved.get('en');
  if (!vadEntry || !speechEntry) {
    throw new Error(`No compatible TinyASR model found for "${language}" (v${libVersion}).`);
  }

  const [vadBytes, modelBytes] = await Promise.all([
    fetchModelBytes(vadEntry.model, signal),
    fetchModelBytes(speechEntry.model, signal),
  ]);

  const modelAlloc = allocBytes(ex, modelBytes);
  const vadAlloc = allocBytes(ex, vadBytes);
  const errPtr = ex.tinyasr_alloc(256);
  new Uint8Array(ex.memory.buffer)[errPtr] = 0;
  try {
    const ptr = ex.tinyasr_load(
      modelAlloc[0],
      modelAlloc[1],
      vadAlloc[0],
      vadAlloc[1],
      errPtr,
      256,
    );
    if (!ptr) {
      const errMsg = readCString(new Uint8Array(ex.memory.buffer), errPtr);
      throw new Error(errMsg || 'Failed to initialize speech recognition model.');
    }
    loadedModels.set(langKey, ptr);
    return ptr;
  } finally {
    freeAlloc(ex, modelAlloc);
    freeAlloc(ex, vadAlloc);
    ex.tinyasr_dealloc(errPtr, 256);
  }
}

export function downmixAndResampleTo16k(
  channels: readonly Float32Array[],
  sampleRate: number,
): Float32Array {
  const first = channels[0];
  if (!first || first.length === 0) return new Float32Array(0);

  const length = first.length;
  const mono = new Float32Array(length);
  if (channels.length === 1) {
    mono.set(first);
  } else {
    const count = channels.length;
    for (let i = 0; i < length; i += 1) {
      let sum = 0;
      for (let c = 0; c < count; c += 1) {
        sum += channels[c]?.[i] ?? 0;
      }
      mono[i] = sum / count;
    }
  }

  if (sampleRate === 16_000) return mono;
  const ratio = sampleRate / 16_000;
  const outLength = Math.max(1, Math.round(length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = mono[idx] ?? 0;
    const b = mono[Math.min(idx + 1, length - 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export function wordsToPlainText(words: readonly TinyAsrWord[]): string {
  let out = '';
  let atLineStart = true;
  for (const w of words) {
    if (w.text === '\n' || w.text === '\n\n') {
      out += w.text;
      atLineStart = true;
      continue;
    }
    if (!atLineStart && !w.join) out += ' ';
    out += w.text;
    atLineStart = false;
  }
  return out.trim();
}

function formatSubtitleTime(seconds: number, separator: ',' | '.'): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${separator}${String(ms).padStart(3, '0')}`;
}

function groupSubtitleCues(
  words: readonly TinyAsrWord[],
): { start: number; end: number; text: string }[] {
  const cues: { start: number; end: number; text: string }[] = [];
  let bucket: TinyAsrWord[] = [];

  const flush = () => {
    const clean = bucket.filter((w) => w.text !== '\n' && w.text !== '\n\n');
    if (clean.length === 0) {
      bucket = [];
      return;
    }
    const first = clean[0]!;
    const last = clean[clean.length - 1]!;
    const start = first.start;
    const end = Math.max(start + 0.4, last.end ?? last.start + 0.6);
    const text = wordsToPlainText(clean);
    if (text) cues.push({ start, end, text });
    bucket = [];
  };

  for (const w of words) {
    if (w.text === '\n' || w.text === '\n\n') {
      flush();
      continue;
    }
    bucket.push(w);
    const first = bucket[0];
    if (bucket.length >= 10 || (first && w.start - first.start >= 4.5)) {
      flush();
    }
  }
  flush();
  return cues;
}

export function wordsToSrt(words: readonly TinyAsrWord[]): string {
  const cues = groupSubtitleCues(words);
  return cues
    .map(
      (cue, i) =>
        `${i + 1}\n${formatSubtitleTime(cue.start, ',')} --> ${formatSubtitleTime(cue.end, ',')}\n${cue.text}`,
    )
    .join('\n\n');
}

export function wordsToVtt(words: readonly TinyAsrWord[]): string {
  const cues = groupSubtitleCues(words);
  const body = cues
    .map(
      (cue) =>
        `${formatSubtitleTime(cue.start, '.')} --> ${formatSubtitleTime(cue.end, '.')}\n${cue.text}`,
    )
    .join('\n\n');
  return body ? `WEBVTT\n\n${body}` : 'WEBVTT\n';
}

export async function transcribePcm16k(
  pcm16k: Float32Array,
  options: {
    language: string;
    signal?: AbortSignal;
    onProgress?: (fraction: number | null, stage: 'loading' | 'transcribing') => void;
  },
): Promise<{
  words: TinyAsrWord[];
  text: string;
  srt: string;
  vtt: string;
  language: string;
}> {
  if (pcm16k.length === 0) {
    throw new Error('The file contains no audio samples to transcribe.');
  }
  options.signal?.throwIfAborted();
  const ex = await getExports();
  const modelPtr = await getLoadedModel(ex, options.language, options.signal, options.onProgress);

  const langAlloc = allocCString(ex, options.language);
  const errPtr = ex.tinyasr_alloc(512);
  new Uint8Array(ex.memory.buffer)[errPtr] = 0;
  let fileCtx = 0;
  try {
    fileCtx = ex.tinyasr_file_new(modelPtr, langAlloc[0], BEAM_SIZE, errPtr, 512);
    if (!fileCtx) {
      const errMsg = readCString(new Uint8Array(ex.memory.buffer), errPtr);
      throw new Error(errMsg || 'Failed to start transcription session.');
    }
  } finally {
    freeAlloc(ex, langAlloc);
    ex.tinyasr_dealloc(errPtr, 512);
  }

  const words: TinyAsrWord[] = [];
  const totalSec = pcm16k.length / 16_000;
  let detectedLang = options.language;

  const drain = () => {
    for (;;) {
      const ptr = ex.tinyasr_file_next(fileCtx);
      if (!ptr) break;
      const mem = new Uint8Array(ex.memory.buffer);
      const jsonStr = readCString(mem, ptr);
      if (jsonStr) {
        const parsed = JSON.parse(jsonStr) as TinyAsrWord[];
        if (Array.isArray(parsed)) words.push(...parsed);
      }
      const langPtr = ex.tinyasr_file_lang(fileCtx);
      const langStr = readCString(new Uint8Array(ex.memory.buffer), langPtr);
      if (langStr) detectedLang = langStr;
      const pos = totalSec > 0 ? Math.min(1, ex.tinyasr_file_position(fileCtx) / totalSec) : 1;
      options.onProgress?.(pos, 'transcribing');
    }
  };

  try {
    for (let offset = 0; offset < pcm16k.length; offset += CHUNK_SAMPLES) {
      options.signal?.throwIfAborted();
      const chunk = pcm16k.subarray(offset, Math.min(offset + CHUNK_SAMPLES, pcm16k.length));
      const pcmPtr = ex.tinyasr_alloc(chunk.length * 4);
      try {
        new Float32Array(ex.memory.buffer, pcmPtr, chunk.length).set(chunk);
        ex.tinyasr_file_push(fileCtx, pcmPtr, chunk.length);
      } finally {
        ex.tinyasr_dealloc(pcmPtr, chunk.length * 4);
      }
      drain();
    }
    ex.tinyasr_file_finish(fileCtx);
    drain();
  } finally {
    ex.tinyasr_file_free(fileCtx);
  }

  const text = wordsToPlainText(words);
  const srt = wordsToSrt(words);
  const vtt = wordsToVtt(words);
  return { words, text, srt, vtt, language: detectedLang };
}

export async function createLiveTinyAsrSession(
  language: string,
  options?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number | null, stage: 'loading' | 'transcribing') => void;
  },
): Promise<{
  pushChunk: (pcm16k: Float32Array) => TinyAsrSessionEvent[];
  finish: () => TinyAsrSessionEvent[];
  dispose: () => void;
}> {
  const ex = await getExports();
  const modelPtr = await getLoadedModel(ex, language, options?.signal, options?.onProgress);
  const langAlloc = allocCString(ex, language);
  const errPtr = ex.tinyasr_alloc(512);
  new Uint8Array(ex.memory.buffer)[errPtr] = 0;
  let sessionPtr = 0;
  try {
    sessionPtr = ex.tinyasr_session_new(
      modelPtr,
      langAlloc[0],
      ex.tinyasr_clock(),
      BEAM_SIZE,
      0,
      errPtr,
      512,
    );
    if (!sessionPtr) {
      const errMsg = readCString(new Uint8Array(ex.memory.buffer), errPtr);
      throw new Error(errMsg || 'Failed to start live speech session.');
    }
  } finally {
    freeAlloc(ex, langAlloc);
    ex.tinyasr_dealloc(errPtr, 512);
  }

  let disposed = false;

  const parseEvents = (ptr: number): TinyAsrSessionEvent[] => {
    const raw = readCString(new Uint8Array(ex.memory.buffer), ptr);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as TinyAsrSessionEvent[]) : [];
  };

  return {
    pushChunk(pcm16k: Float32Array): TinyAsrSessionEvent[] {
      if (disposed || !sessionPtr || pcm16k.length === 0) return [];
      const pcmPtr = ex.tinyasr_alloc(pcm16k.length * 4);
      try {
        new Float32Array(ex.memory.buffer, pcmPtr, pcm16k.length).set(pcm16k);
        return parseEvents(ex.tinyasr_session_push(sessionPtr, pcmPtr, pcm16k.length));
      } finally {
        ex.tinyasr_dealloc(pcmPtr, pcm16k.length * 4);
      }
    },
    finish(): TinyAsrSessionEvent[] {
      if (disposed || !sessionPtr) return [];
      return parseEvents(ex.tinyasr_session_finish(sessionPtr));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (sessionPtr) {
        ex.tinyasr_session_free(sessionPtr);
        sessionPtr = 0;
      }
    },
  };
}

export function encodePcm16kWav(chunks: readonly Float32Array[]): Blob {
  const totalSamples = chunks.reduce((sum, c) => sum + c.length, 0);
  const view = new DataView(new ArrayBuffer(44 + totalSamples * 2));
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, code`WAVEfmt `);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, chunk[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}
