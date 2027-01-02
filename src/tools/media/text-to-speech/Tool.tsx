'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ToolError } from '@/lib/errors';
import {
  Button,
  DownloadButton,
  EmptyState,
  ErrorNotice,
  FieldsForm,
  Notice,
  Pane,
  ProgressBar,
  Select,
  TextArea,
  ToolLayout,
  useFieldValues,
  useInputLimits,
  useObjectUrl,
  useStoredState,
  type FieldsFormProps,
} from '@/ui';
import { orderVoices, pickVoice, splitSentences, type Segment, type VoiceInfo } from './logic';
import { DEFAULT_PIPER_VOICE } from '@/lib/vendor/piper-tts';
import type { PiperProVoiceMeta } from '@/lib/vendor/piper-pro';
import { fields, type Options } from './options';
import { s } from './strings';

type Phase = 'idle' | 'speaking' | 'paused';

/** How long to wait for a browser that fills its voice list late (Chrome, Safari) before saying it has none. */
const VOICE_POLLS = 12;
const VOICE_POLL_MS = 250;

function synthesis(): SpeechSynthesis | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
  if (typeof SpeechSynthesisUtterance !== 'function') return undefined;
  return window.speechSynthesis;
}

const toInfo = (voice: SpeechSynthesisVoice): VoiceInfo => ({
  voiceURI: voice.voiceURI,
  name: voice.name,
  lang: voice.lang,
  localService: voice.localService,
  default: voice.default,
});

export default function TextToSpeech() {
  const synth = useMemo(synthesis, []);
  const { values, set } = useFieldValues(fields);
  const { checkText } = useInputLimits();
  const [text, setText] = useState('');
  const [refusal, setRefusal] = useState<ToolError | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[] | null>(null);
  const [wantedVoice, setWantedVoice] = useStoredState('media/text-to-speech:voice', '');
  const [phase, setPhase] = useState<Phase>('idle');
  const [current, setCurrent] = useState<number | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [neuralVoice, setNeuralVoice] = useState<
    'alba' | 'azelma' | 'vera' | 'andrea' | 'enrique' | 'charles'
  >('andrea');
  const [neuralTemp, setNeuralTemp] = useState(0.4);
  const [neuralEos, setNeuralEos] = useState(-0.8);
  const [neuralSteps, setNeuralSteps] = useState(2);
  const [neuralMaxSec, setNeuralMaxSec] = useState(20);
  const [cloneFile, setCloneFile] = useState<File | null>(null);
  const [neuralStage, setNeuralStage] = useState('');
  const [neuralFraction, setNeuralFraction] = useState<number | null>(null);
  const [neuralError, setNeuralError] = useState('');
  const [neuralResult, setNeuralResult] = useState<{ blob: Blob; seconds: number } | null>(null);
  const neuralAudioUrl = useObjectUrl(neuralResult?.blob ?? null);

  const [piperVoice, setPiperVoice] = useState<string>(DEFAULT_PIPER_VOICE);
  const [piperStage, setPiperStage] = useState('');
  const [piperFraction, setPiperFraction] = useState<number | null>(null);
  const [piperError, setPiperError] = useState('');
  const [piperResult, setPiperResult] = useState<{ blob: Blob; seconds: number } | null>(null);
  const piperAudioUrl = useObjectUrl(piperResult?.blob ?? null);

  const [piperProVoices, setPiperProVoices] = useState<PiperProVoiceMeta[]>([]);
  const [piperProVoice, setPiperProVoice] = useState('es_ES-sharvard-medium');
  const [piperProSpeaker, setPiperProSpeaker] = useState(0);
  const [piperProLength, setPiperProLength] = useState(1.0);
  const [piperProNoise, setPiperProNoise] = useState(0.667);
  const [piperProNoiseW, setPiperProNoiseW] = useState(0.8);
  const [piperProStage, setPiperProStage] = useState('');
  const [piperProFraction, setPiperProFraction] = useState<number | null>(null);
  const [piperProError, setPiperProError] = useState('');
  const [piperProResult, setPiperProResult] = useState<{ blob: Blob; seconds: number } | null>(
    null,
  );
  const piperProAudioUrl = useObjectUrl(piperProResult?.blob ?? null);

  useEffect(() => {
    let active = true;
    void import('@/lib/vendor/piper-pro')
      .then((m) => m.listAllPiperVoices())
      .then((list) => {
        if (!active || list.length === 0) return;
        setPiperProVoices(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const selectedPiperProMeta = useMemo(
    () => piperProVoices.find((v) => v.key === piperProVoice) ?? null,
    [piperProVoices, piperProVoice],
  );
  const piperProSpeakerEntries = useMemo(() => {
    if (!selectedPiperProMeta || selectedPiperProMeta.numSpeakers <= 1) return [];
    const entries = Object.entries(selectedPiperProMeta.speakerIdMap);
    if (entries.length > 0) {
      return entries
        .sort((a, b) => a[1] - b[1])
        .map(([name, id]) => ({ id, label: s.piperProSpeakerOption(name) }));
    }
    return Array.from({ length: selectedPiperProMeta.numSpeakers }, (_, id) => ({
      id,
      label: s.piperProSpeakerNum(id),
    }));
  }, [selectedPiperProMeta]);

  const segments = useMemo(() => splitSentences(text), [text]);
  const offered = useMemo(
    () =>
      orderVoices(
        (voices ?? []).map(toInfo),
        typeof navigator === 'undefined' ? 'en' : navigator.language,
        values.online,
      ),
    [voices, values.online],
  );
  const chosen = pickVoice(offered, wantedVoice);

  // Speech callbacks outlive renders, so they read the latest settings from refs.
  const session = useRef(0);
  const settings = useRef<{ options: Options; voice: SpeechSynthesisVoice | undefined }>({
    options: values,
    voice: undefined,
  });
  settings.current = {
    options: values,
    voice: voices?.find((voice) => voice.voiceURI === chosen?.voiceURI),
  };
  const position = useRef<number | null>(null);
  // Some engines drop an utterance that nothing references before it ends, and never call back.
  const speaking = useRef<SpeechSynthesisUtterance | null>(null);
  const highlight = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!synth) return;
    let polls = 0;
    const read = () => {
      const list = synth.getVoices();
      if (list.length > 0 || polls >= VOICE_POLLS) setVoices(list);
      return list.length > 0;
    };
    const timer = setInterval(() => {
      polls += 1;
      if (read() || polls >= VOICE_POLLS) clearInterval(timer);
    }, VOICE_POLL_MS);
    if (read()) clearInterval(timer);
    synth.addEventListener('voiceschanged', read);
    return () => {
      clearInterval(timer);
      synth.removeEventListener('voiceschanged', read);
      session.current += 1;
      synth.cancel();
    };
  }, [synth]);

  useEffect(() => {
    highlight.current?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  function finish(message: string | null) {
    setPhase('idle');
    setCurrent(null);
    position.current = null;
    setEnding(message);
  }

  function speakFrom(index: number, list: readonly Segment[], token: number) {
    if (!synth) return;
    const segment = list[index];
    if (!segment) {
      finish(s.finished);
      return;
    }
    const { options, voice } = settings.current;
    const utterance = new SpeechSynthesisUtterance(segment.text);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.rate = options.rate;
    utterance.pitch = options.pitch;
    utterance.volume = options.volume / 100;
    utterance.onend = () => {
      if (session.current === token) speakFrom(index + 1, list, token);
    };
    utterance.onerror = (event) => {
      if (session.current !== token) return;
      if (event.error === 'interrupted' || event.error === 'canceled') return;
      session.current += 1;
      finish(null);
      setError(new ToolError(s.speechFailed(event.error), { detail: s.speechFailedDetail }));
    };
    speaking.current = utterance;
    position.current = index;
    setCurrent(index);
    synth.speak(utterance);
  }

  function start(index: number) {
    if (!synth || segments.length === 0) return;
    setError(null);
    setEnding(null);
    session.current += 1;
    synth.cancel();
    // A paused engine stays paused after cancel, and would hold the next sentence.
    if (synth.paused) synth.resume();
    setPhase('speaking');
    // Called inside the click: mobile browsers only speak in answer to a gesture.
    speakFrom(Math.min(Math.max(index, 0), segments.length - 1), segments, session.current);
  }

  function stop() {
    session.current += 1;
    synth?.cancel();
    finish(s.stopped);
  }

  function pause() {
    synth?.pause();
    setPhase('paused');
  }

  function resume() {
    synth?.resume();
    setPhase('speaking');
  }

  function takeText(next: string) {
    const tooLarge = checkText(next);
    setRefusal(tooLarge);
    if (!tooLarge) setText(next);
  }

  const busy = phase !== 'idle';
  const noVoice = voices !== null && !chosen;
  const onlyOnline = noVoice && voices.some((voice) => !voice.localService) && !values.online;

  let status: string;
  if (phase === 'speaking' && current !== null) status = s.progress(current + 1, segments.length);
  else if (phase === 'paused' && current !== null) status = s.paused(current + 1, segments.length);
  else if (ending) status = ending;
  else if (synth && voices === null) status = s.loadingVoices;
  else status = segments.length > 0 ? s.sentences(segments.length) : '';

  if (!synth) {
    return (
      <ToolLayout>
        <ErrorNotice error={new ToolError(s.unsupported)} />
      </ToolLayout>
    );
  }

  async function handleNeuralGenerate() {
    if (!text.trim()) return;
    setNeuralError('');
    setNeuralResult(null);
    setNeuralStage(s.neuralLoading);
    try {
      const [{ resampleToRateMono, synthesizeSpanishSpeech }, audioBufferMod] = await Promise.all([
        import('@/lib/vendor/pocket-tts'),
        cloneFile ? import('@/engines/audio-buffer') : Promise.resolve(null),
      ]);
      let referenceAudio24k: Float32Array | undefined;
      if (cloneFile && audioBufferMod) {
        setNeuralStage(s.neuralEncodingVoice);
        const duration = await audioBufferMod.probeDuration(cloneFile);
        const decoded = await audioBufferMod.decodeAudio(cloneFile, { expectedSeconds: duration });
        referenceAudio24k = resampleToRateMono(decoded.channels, decoded.sampleRate, 24_000);
      }
      setNeuralFraction(null);
      const res = await synthesizeSpanishSpeech(text, {
        voice: neuralVoice,
        referenceAudio24k,
        temperature: neuralTemp,
        eosThreshold: neuralEos,
        lsdSteps: neuralSteps,
        maxSeconds: neuralMaxSec,
        onProgress: (p) => {
          setNeuralFraction(p.fraction);
          if (p.stage === 'loading') {
            setNeuralStage(
              p.loadedAssets !== undefined && p.totalAssets
                ? s.neuralLoadingStep(p.loadedAssets, p.totalAssets)
                : s.neuralLoading,
            );
          } else if (p.stage === 'encoding-voice') {
            setNeuralStage(s.neuralEncodingVoice);
          } else {
            setNeuralStage(
              p.secondsGenerated && p.secondsGenerated > 0
                ? s.neuralSynthesizingSec(p.secondsGenerated)
                : s.neuralSynthesizing,
            );
          }
        },
      });
      setNeuralResult({ blob: res.wavBlob, seconds: res.durationSeconds });
    } catch (err) {
      setNeuralError(err instanceof Error ? err.message : String(err));
    } finally {
      setNeuralStage('');
      setNeuralFraction(null);
    }
  }

  async function handlePiperGenerate() {
    if (!text.trim()) return;
    setPiperError('');
    setPiperResult(null);
    setPiperFraction(null);
    setPiperStage(s.piperSynthesizing);
    try {
      const { synthesizePiperSpeech } = await import('@/lib/vendor/piper-tts');
      const res = await synthesizePiperSpeech(text, {
        voiceId: piperVoice,
        onProgress: (p) => {
          setPiperFraction(p.fraction);
          if (p.stage === 'downloading') {
            const pct = p.fraction !== null ? Math.round(p.fraction * 100) : null;
            setPiperStage(s.piperDownloading(pct));
          } else {
            setPiperStage(s.piperSynthesizing);
          }
        },
      });
      setPiperResult({ blob: res.wavBlob, seconds: res.durationSeconds });
    } catch (err) {
      setPiperError(err instanceof Error ? err.message : String(err));
    } finally {
      setPiperStage('');
      setPiperFraction(null);
    }
  }

  async function handlePiperProGenerate() {
    if (!text.trim()) return;
    setPiperProError('');
    setPiperProResult(null);
    setPiperProFraction(null);
    setPiperProStage(s.piperProSynthesizing);
    try {
      const { synthesizePiperProSpeech } = await import('@/lib/vendor/piper-pro');
      const onnxPath =
        selectedPiperProMeta?.onnxPath ?? 'es/es_ES/sharvard/medium/es_ES-sharvard-medium.onnx';
      const res = await synthesizePiperProSpeech(text, {
        voiceId: piperProVoice,
        onnxPath,
        speakerId: piperProSpeaker,
        lengthScale: piperProLength,
        noiseScale: piperProNoise,
        noiseW: piperProNoiseW,
        onProgress: (p) => {
          setPiperProFraction(p.fraction);
          if (p.stage === 'downloading') {
            const pct = p.fraction !== null ? Math.round(p.fraction * 100) : null;
            setPiperProStage(s.piperProDownloading(pct));
          } else {
            setPiperProStage(s.piperProSynthesizing);
          }
        },
      });
      setPiperProResult({ blob: res.wavBlob, seconds: res.durationSeconds });
    } catch (err) {
      setPiperProError(err instanceof Error ? err.message : String(err));
    } finally {
      setPiperProStage('');
      setPiperProFraction(null);
    }
  }

  return (
    <ToolLayout>
      <Pane
        title={s.textTitle}
        flush
        actions={
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => takeText(s.sample)}>
              {s.sampleButton}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || text === ''}
              onClick={() => takeText('')}
            >
              {s.clear}
            </Button>
          </>
        }
      >
        <TextArea
          bare
          hideLabel
          mono={false}
          label={s.textLabel}
          placeholder={s.placeholder}
          value={text}
          readOnly={busy}
          onChange={takeText}
          rows={8}
        />
        <p className="mt-2 text-xs text-ink-soft">{s.textWritingTips}</p>
      </Pane>
      {refusal ? <ErrorNotice error={refusal} /> : null}

      <Pane title={s.voiceTitle}>
        <div className="flex flex-col gap-4">
          {offered.length > 0 && chosen ? (
            <Select
              label={s.voice}
              value={chosen.voiceURI}
              onChange={setWantedVoice}
              options={offered.map((voice) => ({
                value: voice.voiceURI,
                label: voice.localService
                  ? s.voiceOption(voice.name, voice.lang)
                  : s.voiceOnline(voice.name, voice.lang),
              }))}
            />
          ) : null}
          {noVoice ? (
            <Notice tone="warn" role="status">
              {onlyOnline ? s.onlyOnline : s.noVoices}
            </Notice>
          ) : null}
          <FieldsForm
            fields={fields}
            values={values}
            onChange={set as FieldsFormProps<typeof fields>['onChange']}
            layout="grid"
          />
          <div className="flex flex-wrap items-center gap-2">
            {phase === 'idle' ? (
              <Button
                variant="primary"
                size="lg"
                disabled={segments.length === 0 || !chosen}
                onClick={() => start(0)}
              >
                {s.speak}
              </Button>
            ) : (
              <>
                {phase === 'speaking' ? (
                  <Button variant="primary" size="lg" onClick={pause}>
                    {s.pause}
                  </Button>
                ) : (
                  <Button variant="primary" size="lg" onClick={resume}>
                    {s.resume}
                  </Button>
                )}
                <Button size="lg" onClick={stop}>
                  {s.stop}
                </Button>
                <Button
                  size="lg"
                  disabled={(current ?? 0) <= 0}
                  onClick={() => start((position.current ?? 0) - 1)}
                >
                  {s.previous}
                </Button>
                <Button
                  size="lg"
                  disabled={(current ?? 0) >= segments.length - 1}
                  onClick={() => start((position.current ?? 0) + 1)}
                >
                  {s.next}
                </Button>
              </>
            )}
          </div>
          {error ? <ErrorNotice error={error} /> : null}
        </div>
      </Pane>

      <Pane title={s.neuralHeading}>
        <div className="flex flex-col gap-3">
          <p className="text-xs text-ink-soft">{s.neuralHint}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.neuralVoiceLabel}
              <select
                value={neuralVoice}
                disabled={Boolean(neuralStage) || Boolean(cloneFile)}
                onChange={(e) =>
                  setNeuralVoice(
                    e.target.value as 'alba' | 'azelma' | 'vera' | 'andrea' | 'enrique' | 'charles',
                  )
                }
                className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              >
                <option value="alba">{s.neuralVoiceAlba}</option>
                <option value="azelma">{s.neuralVoiceAzelma}</option>
                <option value="vera">{s.neuralVoiceVera}</option>
                <option value="andrea">{s.neuralVoiceAndrea}</option>
                <option value="enrique">{s.neuralVoiceEnrique}</option>
                <option value="charles">{s.neuralVoiceCharles}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.neuralTempLabel}
              <input
                type="number"
                min={0.1}
                max={1.2}
                step={0.1}
                value={neuralTemp}
                disabled={Boolean(neuralStage)}
                onChange={(e) => setNeuralTemp(Number(e.target.value) || 0.4)}
                className="h-9 w-24 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-44 text-[11px] text-ink-faint">{s.neuralTempHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.neuralEosLabel}
              <input
                type="number"
                min={-4.0}
                max={0.0}
                step={0.2}
                value={neuralEos}
                disabled={Boolean(neuralStage)}
                onChange={(e) => setNeuralEos(Number(e.target.value))}
                className="h-9 w-28 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-48 text-[11px] text-ink-faint">{s.neuralEosHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.neuralStepsLabel}
              <select
                value={neuralSteps}
                disabled={Boolean(neuralStage)}
                onChange={(e) => setNeuralSteps(Number(e.target.value) || 2)}
                className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              >
                <option value={1}>{s.neuralSteps1}</option>
                <option value={2}>{s.neuralSteps2}</option>
                <option value={4}>{s.neuralSteps4}</option>
              </select>
              <span className="max-w-44 text-[11px] text-ink-faint">{s.neuralStepsHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.neuralMaxSecLabel}
              <input
                type="number"
                min={5}
                max={30}
                step={1}
                value={neuralMaxSec}
                disabled={Boolean(neuralStage)}
                onChange={(e) => setNeuralMaxSec(Number(e.target.value) || 20)}
                className="h-9 w-24 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-36 text-[11px] text-ink-faint">{s.neuralMaxSecHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.cloneVoiceLabel}
              <input
                type="file"
                accept="audio/*"
                disabled={Boolean(neuralStage)}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setCloneFile(f);
                }}
                className="text-xs text-ink"
              />
            </label>
            {cloneFile ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={Boolean(neuralStage)}
                onClick={() => setCloneFile(null)}
              >
                {s.cloneVoiceClear}
              </Button>
            ) : null}
            <Button
              variant="primary"
              disabled={!text.trim() || Boolean(neuralStage)}
              onClick={() => void handleNeuralGenerate()}
            >
              {neuralStage || s.neuralGenerate}
            </Button>
          </div>
          {neuralStage ? (
            <div className="flex items-center gap-3">
              <ProgressBar value={neuralFraction} label={neuralStage} />
              <span className="shrink-0 text-xs text-ink-soft">{neuralStage}</span>
            </div>
          ) : null}
          {neuralError ? <p className="text-xs text-danger">{neuralError}</p> : null}
          {neuralResult && neuralAudioUrl ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas p-3">
              <p className="text-xs text-ink-soft">{s.neuralDone(neuralResult.seconds)}</p>
              <audio controls src={neuralAudioUrl} className="h-9 w-full max-w-md" />
              <div>
                <DownloadButton
                  filename="spanish-speech.wav"
                  content={neuralResult.blob}
                  label={s.neuralDownload}
                  size="sm"
                />
              </div>
            </div>
          ) : null}
        </div>
      </Pane>

      <Pane title={s.piperHeading}>
        <div className="flex flex-col gap-3">
          <p className="text-xs text-ink-soft">{s.piperHint}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.piperVoiceLabel}
              <select
                value={piperVoice}
                disabled={Boolean(piperStage)}
                onChange={(e) => setPiperVoice(e.target.value)}
                className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              >
                {[
                  { id: 'es_ES-davefx-medium', label: s.piperVoiceEsDavefx },
                  { id: 'es_ES-sharvard-medium', label: s.piperVoiceEsSharvard },
                  { id: 'es_ES-carlfm-x_low', label: s.piperVoiceEsCarlfm },
                  { id: 'es_MX-ald-medium', label: s.piperVoiceMxAld },
                  { id: 'es_MX-claude-high', label: s.piperVoiceMxClaude },
                  { id: 'ca_ES-upc_ona-medium', label: s.piperVoiceCaOna },
                  { id: 'en_US-amy-medium', label: s.piperVoiceEnAmy },
                  { id: 'en_US-lessac-medium', label: s.piperVoiceEnLessac },
                  { id: 'en_GB-alba-medium', label: s.piperVoiceEnAlba },
                  { id: 'fr_FR-siwis-medium', label: s.piperVoiceFrSiwis },
                  { id: 'de_DE-thorsten-medium', label: s.piperVoiceDeThorsten },
                  { id: 'it_IT-riccardo-x_low', label: s.piperVoiceItRiccardo },
                  { id: 'pt_PT-tugão-medium', label: s.piperVoicePtTugao },
                ].map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <Button
              variant="primary"
              disabled={!text.trim() || Boolean(piperStage)}
              onClick={() => void handlePiperGenerate()}
            >
              {piperStage || s.piperGenerate}
            </Button>
          </div>
          {piperStage ? (
            <div className="flex items-center gap-3">
              <ProgressBar value={piperFraction} label={piperStage} />
              <span className="shrink-0 text-xs text-ink-soft">{piperStage}</span>
            </div>
          ) : null}
          {piperError ? <p className="text-xs text-danger">{piperError}</p> : null}
          {piperResult && piperAudioUrl ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas p-3">
              <p className="text-xs text-ink-soft">{s.piperDone(piperResult.seconds)}</p>
              <audio controls src={piperAudioUrl} className="h-9 w-full max-w-md" />
              <div>
                <DownloadButton
                  filename="piper-speech.wav"
                  content={piperResult.blob}
                  label={s.piperDownload}
                  size="sm"
                />
              </div>
            </div>
          ) : null}
        </div>
      </Pane>

      <Pane title={s.piperProHeading}>
        <div className="flex flex-col gap-3">
          <p className="text-xs text-ink-soft">{s.piperProHint}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.piperProVoiceLabel}
              <select
                value={piperProVoice}
                disabled={Boolean(piperProStage)}
                onChange={(e) => {
                  setPiperProVoice(e.target.value);
                  setPiperProSpeaker(0);
                }}
                className="h-9 max-w-xs rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
              >
                {piperProVoices.length > 0 ? (
                  piperProVoices.map((v) => (
                    <option key={v.key} value={v.key}>
                      {s.piperProVoiceOption(v.languageCode, v.name, v.quality)}
                    </option>
                  ))
                ) : (
                  <option value="es_ES-sharvard-medium">{s.piperVoiceEsSharvard}</option>
                )}
              </select>
            </label>
            {piperProSpeakerEntries.length > 0 ? (
              <label className="flex flex-col gap-1 text-xs text-ink-soft">
                {s.piperProSpeakerLabel}
                <select
                  value={piperProSpeaker}
                  disabled={Boolean(piperProStage)}
                  onChange={(e) => setPiperProSpeaker(Number(e.target.value) || 0)}
                  className="h-9 rounded-lg border border-line-strong bg-canvas px-3 text-sm text-ink"
                >
                  {piperProSpeakerEntries.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.piperProLengthLabel}
              <input
                type="number"
                min={0.5}
                max={2.0}
                step={0.05}
                value={piperProLength}
                disabled={Boolean(piperProStage)}
                onChange={(e) => setPiperProLength(Number(e.target.value) || 1.0)}
                className="h-9 w-24 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-44 text-[11px] text-ink-faint">{s.piperProLengthHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.piperProNoiseLabel}
              <input
                type="number"
                min={0.1}
                max={1.2}
                step={0.05}
                value={piperProNoise}
                disabled={Boolean(piperProStage)}
                onChange={(e) => setPiperProNoise(Number(e.target.value) || 0.667)}
                className="h-9 w-24 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-44 text-[11px] text-ink-faint">{s.piperProNoiseHint}</span>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-soft">
              {s.piperProNoiseWLabel}
              <input
                type="number"
                min={0.1}
                max={1.2}
                step={0.05}
                value={piperProNoiseW}
                disabled={Boolean(piperProStage)}
                onChange={(e) => setPiperProNoiseW(Number(e.target.value) || 0.8)}
                className="h-9 w-24 rounded-lg border border-line-strong bg-canvas px-2 text-sm text-ink"
              />
              <span className="max-w-44 text-[11px] text-ink-faint">{s.piperProNoiseWHint}</span>
            </label>
            <Button
              variant="primary"
              disabled={!text.trim() || Boolean(piperProStage)}
              onClick={() => void handlePiperProGenerate()}
            >
              {piperProStage || s.piperProGenerate}
            </Button>
          </div>
          {piperProStage ? (
            <div className="flex items-center gap-3">
              <ProgressBar value={piperProFraction} label={piperProStage} />
              <span className="shrink-0 text-xs text-ink-soft">{piperProStage}</span>
            </div>
          ) : null}
          {piperProError ? <p className="text-xs text-danger">{piperProError}</p> : null}
          {piperProResult && piperProAudioUrl ? (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-canvas p-3">
              <p className="text-xs text-ink-soft">{s.piperProDone(piperProResult.seconds)}</p>
              <audio controls src={piperProAudioUrl} className="h-9 w-full max-w-md" />
              <div>
                <DownloadButton
                  filename="piper-pro-speech.wav"
                  content={piperProResult.blob}
                  label={s.piperProDownload}
                  size="sm"
                />
              </div>
            </div>
          ) : null}
        </div>
      </Pane>

      {status ? <Notice role="status">{status}</Notice> : null}

      <Pane title={s.readingTitle}>
        {segments.length === 0 ? (
          <EmptyState title={s.emptyTitle}>{s.emptyText}</EmptyState>
        ) : (
          <div
            role="document"
            aria-label={s.readingLabel}
            className="max-h-80 overflow-y-auto leading-relaxed break-words whitespace-pre-wrap text-ink-soft"
          >
            {renderMarked(text, segments, current, highlight)}
          </div>
        )}
      </Pane>
    </ToolLayout>
  );
}

/** The text with the sentence being read in a <mark>, underlined so color is not the only sign. */
function renderMarked(
  text: string,
  segments: readonly Segment[],
  current: number | null,
  ref: { current: HTMLElement | null },
): ReactNode[] {
  const segment = current === null ? undefined : segments[current];
  if (!segment) return [text];
  return [
    text.slice(0, segment.start),
    <mark
      key="current"
      ref={(element) => {
        ref.current = element;
      }}
      className="rounded-sm bg-accent-soft text-ink underline decoration-2 underline-offset-4"
    >
      {text.slice(segment.start, segment.end)}
    </mark>,
    text.slice(segment.end),
  ];
}
