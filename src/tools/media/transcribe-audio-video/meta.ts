import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'transcribe-audio-video',
  category: 'media',
  title: 'Transcribe Audio & Video',
  description:
    'Transcribe speech from audio and video files locally in your browser using TinyASR WebAssembly, and export plain text, SRT, or WebVTT subtitles.',
  intro:
    'Drop an audio or video file and transcribe spoken words directly on your device with TinyASR WebAssembly. Nothing is uploaded: your browser decodes the soundtrack to 16 kHz mono and runs the quantized speech model locally.\n\nChoose plain text (.txt), SubRip (.srt), or WebVTT (.vtt) subtitles. The first run downloads the selected ~35 MB language pack from Hugging Face and caches it in your browser.',
  keywords: [
    'transcribe audio',
    'transcribe video',
    'speech to text',
    'audio to text',
    'video to text',
    'generate subtitles',
    'srt generator',
    'vtt subtitles',
    'tinyasr',
    'offline transcription',
  ],
  related: [
    'media/extract-audio-from-video',
    'media/subtitle-converter',
    'media/subtitle-sync-shifter',
    'media/audio-inspector',
    'media/text-to-speech',
  ],
  flags: { needsWorker: true },
  howItWorks: [
    'Your browser decodes the audio or video soundtrack locally and resamples it to 16 kHz mono PCM.',
    'TinyASR WebAssembly (with Silero VAD) downloads and caches the quantized language model in your browser on first use.',
    'Spoken segments and word timestamps are formatted into plain text, SRT, or WebVTT subtitles ready to copy or download.',
  ],
  faq: [
    {
      q: 'Does my audio or video get uploaded anywhere?',
      a: 'No. Decoding and transcription run entirely inside your browser via WebAssembly. Only the public language model (~30–38 MB) is fetched once from Hugging Face and cached locally.',
    },
    {
      q: 'Which formats are supported?',
      a: 'Any audio or video format your browser can decode, including MP3, WAV, M4A, OGG, MP4, MOV, and WebM.',
    },
    {
      q: 'Can I export subtitles with timestamps?',
      a: 'Yes. Select SubRip (.srt) or WebVTT (.vtt) under Output format to generate timestamped subtitle cues.',
    },
  ],
  accepts: {
    kinds: ['audio/*', 'video/*'],
    action: 'Transcribe',
    intent: 'extract',
    relevance: 72,
  },
  produces: { kinds: ['text/plain', 'application/x-subrip', 'text/vtt'] },
  limits: { maxInputBytes: 1024 * 1024 * 1024, warnBytes: 300 * 1024 * 1024 },
});
