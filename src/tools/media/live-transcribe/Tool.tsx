'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/ui';
import {
  createLiveTinyAsrSession,
  encodePcm16kWav,
  wordsToPlainText,
  wordsToSrt,
  type TinyAsrSessionEvent,
} from '@/lib/vendor/tinyasr';
import { applyLiveEvents, type LiveTranscriptState } from './logic';
import { s } from './strings';

const WORKLET_CODE = `class TinyAsrResampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.o = [];
  }
  process(inputs) {
    const c = inputs[0]?.[0];
    if (!c) return true;
    const r = this.r;
    const n = c.length;
    const x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? c[j - 1] : this.p;
      const b = c[j];
      const d = j + 1 < n ? c[j + 1] : c[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const f = t - k;
      const a = k < 0 ? this.q : x[k];
      this.o.push(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = c[n - 1];
    this.q = x[n - 1];
    if (this.o.length >= 640) {
      const out = Float32Array.from(this.o);
      this.o = [];
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor('tinyasr-resampler', TinyAsrResampler);`;

const LANGUAGES = [
  { value: 'es', label: s.langEs },
  { value: 'en', label: s.langEn },
  { value: 'pt', label: s.langPt },
  { value: 'it', label: s.langIt },
  { value: 'fr', label: s.langFr },
  { value: 'de', label: s.langDe },
  { value: 'ru', label: s.langRu },
  { value: 'uk', label: s.langUk },
];

export default function LiveTranscribe() {
  const [language, setLanguage] = useState('es');
  const [rawMic, setRawMic] = useState(true);
  const [status, setStatus] = useState<'idle' | 'loading' | 'listening' | 'stopped'>('idle');
  const [error, setError] = useState('');
  const [transcriptState, setTranscriptState] = useState<LiveTranscriptState>({
    committed: [],
    open: [],
    tail: [],
  });
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const sessionRef = useRef<Awaited<ReturnType<typeof createLiveTinyAsrSession>> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void ctxRef.current?.close();
      sessionRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const applyEvents = (events: TinyAsrSessionEvent[]) => {
    if (events.length === 0) return;
    setTranscriptState((prev) => applyLiveEvents(prev, events));
  };

  async function handleStart() {
    setError('');
    setStatus('loading');
    setTranscriptState((prev) => ({ ...prev, open: [], tail: [] }));
    chunksRef.current = [];
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }

    try {
      const session = await createLiveTinyAsrSession(language);
      sessionRef.current = session;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: rawMic
          ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
          : true,
      });
      streamRef.current = stream;

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const workletUrl = URL.createObjectURL(new Blob([WORKLET_CODE], { type: 'text/javascript' }));
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } finally {
        URL.revokeObjectURL(workletUrl);
      }

      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'tinyasr-resampler');
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        const chunk = ev.data;
        chunksRef.current.push(chunk);
        if (sessionRef.current) {
          applyEvents(sessionRef.current.pushChunk(chunk));
        }
      };
      source.connect(node);
      if (ctx.state === 'suspended') await ctx.resume();
      setStatus('listening');
    } catch (err) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      void ctxRef.current?.close();
      ctxRef.current = null;
      sessionRef.current?.dispose();
      sessionRef.current = null;
      setError(err instanceof Error ? err.message : s.micErrorFallback);
      setStatus('idle');
    }
  }

  function handleStop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close();
    ctxRef.current = null;

    if (sessionRef.current) {
      applyEvents(sessionRef.current.finish());
      sessionRef.current.dispose();
      sessionRef.current = null;
    }
    setTranscriptState((prev) => ({ ...prev, open: [], tail: [] }));
    if (chunksRef.current.length > 0) {
      const wavBlob = encodePcm16kWav(chunksRef.current);
      setAudioUrl(URL.createObjectURL(wavBlob));
    }
    setStatus('stopped');
  }

  function handleClear() {
    setTranscriptState({ committed: [], open: [], tail: [] });
    chunksRef.current = [];
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
    }
    if (status === 'stopped') setStatus('idle');
  }

  const committedText = useMemo(
    () => wordsToPlainText([...transcriptState.committed, ...transcriptState.open]),
    [transcriptState.committed, transcriptState.open],
  );
  const tailText = useMemo(() => wordsToPlainText(transcriptState.tail), [transcriptState.tail]);
  const plainText = useMemo(
    () =>
      wordsToPlainText([
        ...transcriptState.committed,
        ...transcriptState.open,
        ...transcriptState.tail,
      ]),
    [transcriptState.committed, transcriptState.open, transcriptState.tail],
  );
  const srtText = useMemo(() => wordsToSrt(transcriptState.committed), [transcriptState.committed]);

  function downloadFile(name: string, content: string, mime: string) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleCopy() {
    if (!plainText) return;
    await navigator.clipboard.writeText(plainText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const statusText =
    status === 'loading'
      ? s.statusLoading
      : status === 'listening'
        ? s.statusListening
        : status === 'stopped'
          ? s.statusStopped
          : s.statusIdle;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-surface p-4">
        <label className="flex flex-col gap-1 text-xs font-medium text-ink-soft">
          {s.languageLabel}
          <select
            value={language}
            disabled={status === 'loading' || status === 'listening'}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang.value} value={lang.value}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex h-9 items-center gap-2 text-xs text-ink-soft">
          <input
            type="checkbox"
            checked={rawMic}
            disabled={status === 'loading' || status === 'listening'}
            onChange={(e) => setRawMic(e.target.checked)}
            className="rounded border-line-strong"
          />
          {s.rawMicLabel}
        </label>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {status === 'listening' ? (
            <Button variant="primary" onClick={handleStop}>
              {s.stopButton}
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={status === 'loading'}
              onClick={() => void handleStart()}
            >
              {s.startButton}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={status === 'listening' || (!plainText && !audioUrl)}
            onClick={handleClear}
          >
            {s.clearButton}
          </Button>
        </div>
      </div>

      <p className="text-xs text-ink-soft">{statusText}</p>
      {error ? <p className="text-xs text-danger">{error}</p> : null}

      <div className="min-h-40 rounded-xl border border-line bg-surface p-4 text-sm leading-relaxed whitespace-pre-wrap text-ink">
        {plainText ? (
          <>
            <span>{committedText}</span>
            {tailText ? (
              <span className="text-ink-faint">
                {committedText ? ' ' : ''}
                {tailText}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-ink-faint">{s.emptyTranscript}</span>
        )}
      </div>

      {audioUrl ? (
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="mb-2 text-xs font-medium text-ink-soft">{s.playbackLabel}</p>
          <audio controls src={audioUrl} className="h-9 w-full max-w-md" />
        </div>
      ) : null}

      {plainText ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void handleCopy()}>
            {copied ? s.copiedButton : s.copyButton}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => downloadFile('transcript.txt', plainText, 'text/plain;charset=utf-8')}
          >
            {s.downloadTxt}
          </Button>
          {srtText ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => downloadFile('transcript.srt', srtText, 'application/x-subrip')}
            >
              {s.downloadSrt}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
