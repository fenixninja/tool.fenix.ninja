'use client';

import { useState } from 'react';
import { code } from '@/lib/strings';
import { s } from '@/strings/shells/file';
import { Button } from '@/ui';

const LANG_OPTIONS = [
  { value: 'es', label: s.langEs },
  { value: 'en', label: s.langEn },
  { value: 'pt', label: s.langPt },
  { value: 'it', label: s.langIt },
  { value: 'fr', label: s.langFr },
  { value: 'de', label: s.langDe },
  { value: 'ru', label: s.langRu },
  { value: 'uk', label: s.langUk },
];

type StoredProvider = {
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
};

async function translateWithByok(text: string, targetLang: string): Promise<string | null> {
  if (typeof window === 'undefined' || !text.trim()) return null;
  let cfg: StoredProvider | null = null;
  try {
    const raw = window.localStorage.getItem('oaw.provider.v1');
    if (raw) cfg = JSON.parse(raw) as StoredProvider;
  } catch {
    cfg = null;
  }
  if (!cfg || !cfg.provider || cfg.provider === 'deterministic' || !cfg.apiKey) {
    return null;
  }

  const prompt = code`Translate the following transcript into ${targetLang}. Preserve line breaks and return only the translated text:\n\n${text}`;
  if (cfg.provider === 'gemini') {
    const base = (cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta/models').replace(
      /\/+$/,
      '',
    );
    const model = cfg.model || 'gemini-3.5-flash-lite';
    const res = await fetch(`${base}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  }

  if (cfg.provider === 'openai' || cfg.provider === 'openai-compatible') {
    const endpoint = cfg.baseUrl || 'https://api.openai.com/v1/chat/completions';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: code`Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model || 'gpt-4o-mini',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
      }),
    });
    if (!res.ok) throw new Error(`${cfg.provider} HTTP ${res.status}`);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return json.choices?.[0]?.message?.content?.trim() || null;
  }

  return null;
}

export function InlineTranscribePanel({ blob, name }: { blob: Blob; name: string }) {
  const [language, setLanguage] = useState('es');
  const [translateTo, setTranslateTo] = useState('none');
  const [busyStage, setBusyStage] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [transcript, setTranscript] = useState('');
  const [srt, setSrt] = useState('');
  const [translated, setTranslated] = useState('');
  const [copied, setCopied] = useState(false);

  async function handleTranscribe() {
    setError('');
    setNotice('');
    setTranslated('');
    setBusyStage(s.loadingModelStage);
    try {
      const [{ decodeAudio, probeDuration }, { downmixAndResampleTo16k, transcribePcm16k }] =
        await Promise.all([import('@/engines/audio-buffer'), import('@/lib/vendor/tinyasr')]);

      const file = blob instanceof File ? blob : new File([blob], name, { type: blob.type });
      const duration = await probeDuration(file);
      const decoded = await decodeAudio(file, { expectedSeconds: duration });
      const pcm16k = downmixAndResampleTo16k(decoded.channels, decoded.sampleRate);

      const res = await transcribePcm16k(pcm16k, {
        language,
        onProgress: (_fraction, stage) => {
          setBusyStage(stage === 'loading' ? s.loadingModelStage : s.transcribingStage);
        },
      });
      setTranscript(res.text);
      setSrt(res.srt);

      if (translateTo !== 'none' && res.text) {
        setBusyStage(s.translatingStage);
        const out = await translateWithByok(res.text, translateTo);
        if (out) {
          setTranslated(out);
        } else {
          setNotice(s.translateNeedByok);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStage('');
    }
  }

  function saveText(ext: string, content: string, mime: string) {
    const base = name.replace(/\.[^.]+$/, '') || 'transcript';
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleCopy() {
    const textToCopy = translated ? `${transcript}\n\n---\n${translated}` : transcript;
    if (!textToCopy) return;
    await navigator.clipboard.writeText(textToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <details className="mt-2 rounded-md border border-line bg-canvas px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-ink-soft hover:text-ink">
        {s.transcribeToggle}
      </summary>
      <div className="mt-2.5 space-y-2.5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[11px] text-ink-soft">
            {s.transcribeLangLabel}
            <select
              value={language}
              disabled={Boolean(busyStage)}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
            >
              {LANG_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-ink-soft">
            {s.translateTargetLabel}
            <select
              value={translateTo}
              disabled={Boolean(busyStage)}
              onChange={(e) => setTranslateTo(e.target.value)}
              className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
            >
              <option value="none">{s.translateNone}</option>
              {LANG_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            variant="secondary"
            disabled={Boolean(busyStage)}
            onClick={() => void handleTranscribe()}
          >
            {busyStage || s.transcribeAction}
          </Button>
        </div>

        {error ? <p className="text-danger">{error}</p> : null}
        {notice ? <p className="text-ink-soft">{notice}</p> : null}

        {transcript ? (
          <div className="space-y-2">
            <pre className="max-h-36 overflow-auto rounded border border-line bg-surface p-2 font-sans text-xs whitespace-pre-wrap text-ink">
              {transcript}
            </pre>
            {translated ? (
              <div>
                <p className="mb-1 text-[11px] font-medium text-ink-soft">{s.translatedHeading}</p>
                <pre className="max-h-36 overflow-auto rounded border border-line bg-surface p-2 font-sans text-xs whitespace-pre-wrap text-ink">
                  {translated}
                </pre>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => void handleCopy()}>
                {copied ? s.copiedTranscript : s.copyTranscript}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => saveText('txt', transcript, 'text/plain;charset=utf-8')}
              >
                {s.downloadTxt}
              </Button>
              {srt ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => saveText('srt', srt, 'application/x-subrip')}
                >
                  {s.downloadSrt}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </details>
  );
}
