import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'live-transcribe',
  category: 'media',
  title: 'Live Speech Transcriber',
  description:
    'Transcribe microphone speech in real time inside your browser using TinyASR WebAssembly, with live streaming text, audio playback, and TXT/SRT export.',
  intro:
    'Press Start Microphone, speak in your chosen language, and watch your words appear in real time as TinyASR WebAssembly transcribes directly on your device. Nothing leaves your browser.\n\nWhen you stop recording, you can play back the 16 kHz audio take right on the page, copy the transcript, or download it as plain text (.txt) or SubRip subtitles (.srt).',
  keywords: [
    'live transcription',
    'real time speech to text',
    'voice dictation',
    'microphone to text',
    'speech recognition',
    'tinyasr live',
    'browser dictation',
    'offline voice typing',
  ],
  related: [
    'media/transcribe-audio-video',
    'media/voice-recorder',
    'media/mic-camera-test',
    'media/subtitle-converter',
    'media/text-to-speech',
  ],
  flags: { needsWorker: true },
  howItWorks: [
    'Your browser captures microphone audio with an AudioWorklet and resamples it to 16 kHz mono PCM in 40 ms chunks.',
    'TinyASR WebAssembly processes each chunk incrementally using Silero VAD and the cached quantized language model.',
    'Committed words and live hypotheses stream onto the page, and stopping builds a playable WAV recording alongside TXT and SRT exports.',
  ],
  faq: [
    {
      q: 'Does live transcription send audio to any server?',
      a: 'No. Microphone capture and speech recognition run 100% inside your browser via WebAssembly.',
    },
    {
      q: 'Why does the first run take a few seconds before listening?',
      a: 'On the first run for a language, your browser downloads the ~30–38 MB quantized TinyASR model from Hugging Face and caches it locally for future sessions.',
    },
    {
      q: 'What does Raw microphone mode do?',
      a: 'It disables browser echo cancellation, noise suppression, and auto gain control so TinyASR hears raw microphone audio, which often improves accuracy in quiet rooms.',
    },
  ],
});
