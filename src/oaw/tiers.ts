import { registryEntries } from '@/generated/registry';
import type { ResolvedTool } from '@/lib/tool';

export type ExecutionTier = 'isomorphic' | 'worker-wasm' | 'browser-only';
export type ShortTier = 'A' | 'B' | 'C';
export type CallableChannel = 'webmcp' | 'mcp' | 'a2a' | 'rest';

/**
 * Browser-only globals, DOM/Canvas/Audio/Media APIs, and browser-only helpers
 * from `@/lib/files` that mark a primary tool as Tier C (`browser-only`).
 */
export const BROWSER_ONLY_API =
  /\b(OffscreenCanvas|createImageBitmap|ImageData|HTMLCanvasElement|CanvasRenderingContext2D|OfflineAudioContext|AudioContext|webkitAudioContext|DOMParser|MediaRecorder|requestAnimationFrame|cancelAnimationFrame|AudioWorklet|SpeechSynthesis|speechSynthesis|XMLSerializer|VideoDecoder|VideoEncoder|AudioDecoder|AudioEncoder|ImageDecoder|HTMLVideoElement|HTMLAudioElement|HTMLImageElement|VideoFrame|navigator\.mediaDevices|navigator\.clipboard|navigator\.userAgent|Path2D|FontFace|document\.createElement|document\.createElementNS|createCanvas|decodeImage|canvasToBlob|context2d|createOrientedBitmap|renderScaled|stepDown|writableImageTypes|knownWritableImageTypes|likelyWritableImageTypes)\b/;

export const HEAVY_PACKAGES: ReadonlySet<string> = new Set([
  'pdf-lib',
  'xlsx',
  'docx',
  'hyparquet',
  '@zip.js/zip.js',
]);

/** Primary tools classified as Tier B (`worker-wasm`, 44 total). */
export const TIER_B_IDS: ReadonlySet<string> = new Set([
  'business/nda-generator',
  'business/timesheet-to-invoice',
  'data/csv-to-xlsx',
  'data/excel-viewer',
  'data/parquet-viewer',
  'data/xlsx-to-csv',
  'files/encrypted-zip-creator',
  'media/transcribe-audio-video',
  'pdf/add-pdf-margins',
  'pdf/delete-pdf-pages',
  'pdf/duplicate-pdf-pages',
  'pdf/extract-pdf-pages',
  'pdf/fill-pdf-form',
  'pdf/insert-blank-pdf-pages',
  'pdf/interleave-pdf-scans',
  'pdf/merge-pdf',
  'pdf/pdf-accessibility-checker',
  'pdf/pdf-annotations-exporter',
  'pdf/pdf-attachment-extractor',
  'pdf/pdf-bookmarks-editor',
  'pdf/pdf-form-fields-inspector',
  'pdf/pdf-letterhead-overlay',
  'pdf/pdf-link-extractor',
  'pdf/pdf-metadata-editor',
  'pdf/pdf-page-counter',
  'pdf/pdf-page-dimensions',
  'pdf/pdf-page-organizer',
  'pdf/pdf-size-analyzer',
  'pdf/pdf-structure-inspector',
  'pdf/pdf-to-epub',
  'pdf/pdf-to-html',
  'pdf/pdf-to-markdown',
  'pdf/pdf-to-text',
  'pdf/pdf-word-counter',
  'pdf/protect-pdf',
  'pdf/remove-pdf-metadata',
  'pdf/reorder-pdf-pages',
  'pdf/resize-pdf-pages',
  'pdf/rotate-pdf',
  'pdf/search-multiple-pdfs',
  'pdf/split-pdf',
  'pdf/split-pdf-by-bookmarks',
  'pdf/split-pdf-by-size',
  'pdf/split-pdf-spreads',
  'security/password-strength-checker',
]);

/**
 * Node-feasible Tier B primary tools supported by remote MCP/A2A/REST dispatchers.
 * Excludes tools requiring `pdfjs-dist` worker/cmaps/fonts or `qpdf-wasm` Worker.
 */
export const TIER_B_SUPPORTED_IDS: ReadonlySet<string> = new Set([
  'security/password-strength-checker',
  'data/csv-to-xlsx',
  'data/xlsx-to-csv',
  'data/excel-viewer',
  'data/parquet-viewer',
  'files/encrypted-zip-creator',
  'business/nda-generator',
  'business/timesheet-to-invoice',
  'pdf/add-pdf-margins',
  'pdf/delete-pdf-pages',
  'pdf/duplicate-pdf-pages',
  'pdf/extract-pdf-pages',
  'pdf/fill-pdf-form',
  'pdf/insert-blank-pdf-pages',
  'pdf/merge-pdf',
  'pdf/pdf-accessibility-checker',
  'pdf/pdf-attachment-extractor',
  'pdf/pdf-bookmarks-editor',
  'pdf/pdf-form-fields-inspector',
  'pdf/pdf-metadata-editor',
  'pdf/pdf-page-counter',
  'pdf/pdf-page-dimensions',
  'pdf/pdf-page-organizer',
  'pdf/pdf-structure-inspector',
  'pdf/remove-pdf-metadata',
  'pdf/reorder-pdf-pages',
  'pdf/resize-pdf-pages',
  'pdf/rotate-pdf',
  'pdf/split-pdf',
]);

/** Primary tools classified as Tier C (`browser-only`, 226 total). */
export const TIER_C_IDS: ReadonlySet<string> = new Set([
  'business/business-card-maker',
  'business/business-model-canvas',
  'business/email-signature-generator',
  'business/expense-report',
  'business/gantt-chart-maker',
  'business/label-sheet-printer',
  'business/meeting-cost-calculator',
  'business/qr-code-scanner',
  'business/receipt-scanner',
  'business/wifi-qr-code',
  'calc/countdown-timer',
  'calc/dpi-print-size-calculator',
  'calc/event-countdown',
  'calc/pomodoro-timer',
  'calc/running-pace-calculator',
  'calc/speed-distance-time',
  'calc/stopwatch',
  'code/browser-info',
  'code/code-to-image',
  'code/html-entity-encoder',
  'code/user-agent-parser',
  'data/csv-pivot-table',
  'data/geojson-viewer',
  'data/html-table-to-csv',
  'data/json-studio',
  'data/table-format-converter',
  'data/xpath-tester',
  'design/background-generator',
  'design/clip-path-maker',
  'design/color-blindness-simulator',
  'design/font-pairing',
  'design/font-preview',
  'design/mesh-gradient-generator',
  'design/noise-texture-generator',
  'design/pattern-generator',
  'design/pixel-art-editor',
  'design/svg-blob-generator',
  'design/svg-to-png',
  'design/svg-viewer',
  'design/svg-wave-generator',
  'files/batch-image-processor',
  'files/docx-viewer',
  'files/duplicate-file-finder',
  'files/eml-viewer',
  'files/notebook-viewer',
  'files/zip-browser',
  'image/add-background-to-image',
  'image/add-text-to-gif',
  'image/add-text-to-image',
  'image/app-icon-generator',
  'image/auto-white-balance',
  'image/base64-to-image',
  'image/batch-crop-to-ratio',
  'image/batch-image-compressor',
  'image/batch-image-rotate',
  'image/batch-image-transform',
  'image/browser-mockup',
  'image/chroma-key-remover',
  'image/circle-crop',
  'image/compress-image-to-size',
  'image/contact-sheet',
  'image/dominant-color-extractor',
  'image/exif-editor',
  'image/favicon-generator',
  'image/gif-maker',
  'image/halftone-effect',
  'image/image-border-frame',
  'image/image-color-blindness-preview',
  'image/image-color-picker',
  'image/image-combiner',
  'image/image-compare',
  'image/image-compressor',
  'image/image-converter',
  'image/image-cropper',
  'image/image-denoise',
  'image/image-dimensions',
  'image/image-dithering',
  'image/image-effects',
  'image/image-flipper',
  'image/image-histogram',
  'image/image-overlay',
  'image/image-resizer',
  'image/image-rotator',
  'image/image-splitter',
  'image/image-to-ascii',
  'image/image-to-base64',
  'image/image-to-ico',
  'image/image-to-svg-tracer',
  'image/image-to-text',
  'image/image-viewer',
  'image/image-watermark',
  'image/levels-curves-editor',
  'image/lut-color-grading',
  'image/meme-generator',
  'image/passport-photo-maker',
  'image/photo-collage-maker',
  'image/photo-editor',
  'image/polaroid-frame-maker',
  'image/poster-splitter',
  'image/remove-solid-background',
  'image/replace-color',
  'image/rounded-corners',
  'image/screenshot-studio',
  'image/signature-extractor',
  'image/signature-generator',
  'image/sprite-sheet-generator',
  'image/tiff-to-png',
  'media/8d-audio-converter',
  'media/add-text-to-video',
  'media/audio-equalizer',
  'media/audio-fade',
  'media/audio-inspector',
  'media/audio-joiner',
  'media/audio-mixer',
  'media/audio-pitch-shifter',
  'media/audio-spectrogram',
  'media/audio-speed-changer',
  'media/audio-tag-editor',
  'media/audio-tempo-changer',
  'media/audio-to-mp3',
  'media/audio-to-opus',
  'media/audio-to-wav',
  'media/audio-trimmer',
  'media/audio-volume',
  'media/audio-waveform-image',
  'media/audiogram-video-maker',
  'media/bpm-detector',
  'media/compress-video',
  'media/crop-video',
  'media/drum-machine',
  'media/dtmf-tone-generator',
  'media/extract-audio-from-video',
  'media/gif-frame-extractor',
  'media/guitar-tuner',
  'media/hearing-test',
  'media/images-to-video',
  'media/loudness-meter',
  'media/metronome',
  'media/mic-camera-test',
  'media/mute-video',
  'media/noise-generator',
  'media/normalize-audio',
  'media/remove-silence',
  'media/resize-video',
  'media/reverse-audio',
  'media/ringtone-maker',
  'media/rotate-flip-video',
  'media/screen-recorder',
  'media/slowed-reverb-maker',
  'media/sound-level-meter',
  'media/speaker-test',
  'media/stereo-mono-converter',
  'media/text-to-speech',
  'media/tone-generator',
  'media/trim-video',
  'media/video-converter',
  'media/video-frame-extractor',
  'media/video-looper',
  'media/video-merger',
  'media/video-metadata',
  'media/video-speed-changer',
  'media/video-thumbnail-grid',
  'media/video-to-gif',
  'media/video-volume-booster',
  'media/virtual-piano',
  'media/vocal-remover',
  'media/voice-changer',
  'media/live-transcribe',
  'media/voice-recorder',
  'media/webcam-photo',
  'media/webcam-recorder',
  'pdf/add-image-to-pdf',
  'pdf/add-pdf-page-numbers',
  'pdf/combine-pdf-and-images',
  'pdf/compare-pdfs',
  'pdf/compress-pdf',
  'pdf/compress-pdf-to-size',
  'pdf/crop-pdf',
  'pdf/docx-to-pdf',
  'pdf/excel-to-pdf',
  'pdf/extract-pdf-images',
  'pdf/grayscale-pdf',
  'pdf/images-to-pdf',
  'pdf/invert-pdf-colors',
  'pdf/ocr-pdf',
  'pdf/pdf-bates-numbering',
  'pdf/pdf-booklet',
  'pdf/pdf-date-stamp',
  'pdf/pdf-editor',
  'pdf/pdf-flatten',
  'pdf/pdf-header-footer',
  'pdf/pdf-n-up',
  'pdf/pdf-presentation',
  'pdf/pdf-scan-effect',
  'pdf/pdf-table-extractor',
  'pdf/pdf-to-docx',
  'pdf/pdf-to-images',
  'pdf/pdf-to-long-image',
  'pdf/pdf-to-pptx',
  'pdf/pdf-to-webp',
  'pdf/pdf-viewer',
  'pdf/pptx-to-pdf',
  'pdf/rasterize-pdf',
  'pdf/read-pdf-aloud',
  'pdf/redact-pdf',
  'pdf/remove-blank-pdf-pages',
  'pdf/sign-pdf',
  'pdf/text-to-pdf',
  'pdf/watermark-pdf',
  'security/browser-fingerprint-viewer',
  'security/image-steganography',
  'security/totp-generator',
  'social/emoji-picker',
  'social/link-in-bio-builder',
  'social/open-graph-preview',
  'social/profile-picture-maker',
  'social/quote-card-maker',
  'social/serp-snippet-preview',
  'social/short-video-safe-zones',
  'social/social-image-maker',
  'social/social-image-resizer',
  'social/social-image-size-guide',
  'text/docx-to-markdown',
  'text/morse-code-translator',
  'text/rich-text-to-markdown',
  'text/strip-html-tags',
  'text/word-cloud-generator',
]);

export type ToolTierRef =
  string | Pick<ResolvedTool, 'host'> | { category: string; slug: string; preset?: { of: string } };

const hostById = new Map<string, string>(
  registryEntries.map((entry) => [
    `${entry.category}/${entry.slug}`,
    entry.preset ?? `${entry.category}/${entry.slug}`,
  ]),
);

export function resolveHostId(tool: ToolTierRef): string {
  if (typeof tool === 'string') return hostById.get(tool) ?? tool;
  if ('host' in tool) return tool.host;
  return tool.preset ? tool.preset.of : `${tool.category}/${tool.slug}`;
}

export function tierOf(tool: ToolTierRef): ExecutionTier {
  const hostId = resolveHostId(tool);
  if (TIER_C_IDS.has(hostId)) return 'browser-only';
  if (TIER_B_IDS.has(hostId)) return 'worker-wasm';
  return 'isomorphic';
}

export function shortTierOf(input: ExecutionTier | ToolTierRef): ShortTier {
  const tier =
    input === 'isomorphic' || input === 'worker-wasm' || input === 'browser-only'
      ? input
      : tierOf(input);
  switch (tier) {
    case 'isomorphic':
      return 'A';
    case 'worker-wasm':
      return 'B';
    case 'browser-only':
      return 'C';
  }
}

export function isRemoteCallable(tool: ToolTierRef): boolean {
  const hostId = resolveHostId(tool);
  const tier = tierOf(hostId);
  if (tier === 'isomorphic') return true;
  if (tier === 'worker-wasm') return TIER_B_SUPPORTED_IDS.has(hostId);
  return false;
}

export function callableChannelsOf(tool: ToolTierRef): CallableChannel[] {
  return isRemoteCallable(tool) ? ['webmcp', 'mcp', 'a2a', 'rest'] : ['webmcp'];
}
