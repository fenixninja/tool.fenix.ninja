import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'text-to-speech',
  category: 'media',
  title: 'Text to Speech Reader',
  description:
    'Hear text read aloud by device voices, or synthesize natural Spanish speech into a downloadable WAV locally in your browser with optional voice cloning.',
  intro:
    'Paste an article, a draft or your notes and listen to it instead of reading: proofreading by ear catches missing words and clumsy sentences that the eye skips. Choose a voice, set the speed and pitch, and follow along as each sentence is marked while it is read. Pause, step back or skip ahead a sentence at any time.\n\nThe voices are the ones your system and browser provide, so the choice differs between a phone, a Mac and a Windows PC. Only voices that run on the device are offered unless you allow online ones. This tool plays the speech; it cannot save it as an audio file.',
  keywords: [
    'read aloud',
    'tts',
    'speak text',
    'voice reader',
    'listen to text',
    'proofread by ear',
    'speech synthesis',
    'local ai',
    'ia local',
    'neural tts',
    'spanish tts',
    'voice cloning',
    'clonar voz',
    'text to wav',
    'dictation playback',
    'screen reader alternative',
  ],
  related: [
    'text/word-counter',
    'text/case-converter',
    'media/voice-recorder',
    'media/audio-to-wav',
  ],
  howItWorks: [
    'The text is split into sentences with the browser’s own sentence rules, and any sentence longer than about 220 characters is cut at a comma or a space, because some speech engines stall on long passages.',
    'Each piece is handed to the speech engine of your browser in turn, with the voice, speed, pitch and volume you set. Changes take effect from the next sentence.',
    'The sentence being read is marked in the reading view and announced as a count, so you can follow along or jump back and forth.',
  ],
  faq: [
    {
      q: 'Can I download the speech as an MP3 or WAV?',
      a: 'Yes — use the Neural Spanish Voice & Voice Cloning section on this page to synthesize natural Spanish speech into a 24 kHz WAV file directly in your browser (with optional 5–10 s voice cloning). Browser system voices at the top can only play aloud.',
    },
    {
      q: 'Why are there different voices on my phone and my computer?',
      a: 'The voices come from your operating system and browser, not from this site. You can usually add more, in other languages too, in the speech or accessibility settings of your system.',
    },
    {
      q: 'Does my text leave my device?',
      a: 'Not with the voices offered by default, which run on your device. Some browsers also list online voices that send the text to a speech service; they are hidden unless you turn on the option for them, and are marked as online in the list.',
    },
    {
      q: 'Why does reading pause briefly between sentences?',
      a: 'Each sentence is spoken as a separate request so the highlight can follow it and long texts do not stall. Most voices make the gap barely noticeable.',
    },
    {
      q: 'How much text can it read?',
      a: 'Up to 100 KB of text, roughly 15,000 words, well over an hour of listening at normal speed.',
    },
  ],
  accepts: {
    kinds: [],
    action: 'Read aloud',
    intent: 'convert',
    relevance: 40,
    text: ['prose'],
  },
  limits: { maxTextBytes: 100 * 1024 },
});
