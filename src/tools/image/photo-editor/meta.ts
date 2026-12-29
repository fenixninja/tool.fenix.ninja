import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'photo-editor',
  category: 'image',
  title: 'Photo Editor',
  description:
    'Edit photos non-destructively in your browser with crop, rotate, tone adjustments, presets, blur, sharpen, text overlays, and PNG, JPEG, or WebP export.',
  intro:
    'Open any photo and refine it from one non-destructive studio without uploading a single pixel. Switch between four focused panels—Crop & Transform, Adjust, Filters, and Annotate—with unlimited step-by-step Undo and Redo plus an instant Before/After comparison toggle.\n\nCrop freely or to classic aspect ratios, rotate and mirror, tune exposure, temperature, gamma, brightness, contrast, and saturation, apply film presets or duotone, blur, sharpen, and vignette effects, and place crisp wrapped text overlays before saving as PNG, JPEG, or WebP.',
  keywords: [
    'photo studio',
    'image editor',
    'crop photo',
    'adjust brightness contrast',
    'color temperature',
    'photo filters',
    'text on photo',
    'non destructive editing',
    'before after compare',
    'edit heic',
  ],
  related: [
    'image/image-cropper',
    'image/image-effects',
    'image/levels-curves-editor',
    'image/add-text-to-image',
    'image/image-resizer',
    'image/image-compressor',
  ],
  flags: { needsWorker: true },
  howItWorks: [
    'Photos decode right side up in your browser, including HEIC and HEIF images via a self-hosted decoder loaded only when needed.',
    'All edits are stored as non-destructive parameters on top of the original decoded bitmap, so you can undo, redo, reset any section, or compare against the original at any moment.',
    'Tone adjustments use 256-entry lookup tables and pixel filters run in a Web Worker for large images so sliders and previews stay responsive.',
    'When you export, the crop, orientation, pixel adjustments, filters, and text overlay are rendered cleanly at full resolution and encoded as PNG, JPEG, or WebP.',
  ],
  faq: [
    {
      q: 'Are my edits destructive to the original image?',
      a: 'No. Your original decoded image stays untouched in memory while every crop, adjustment, filter, and text annotation is re-applied non-destructively until you save a new copy.',
    },
    {
      q: 'Which image formats can I open and export?',
      a: 'You can open PNG, JPEG, WebP, GIF, BMP, AVIF, TIFF, and HEIC/HEIF photos up to 100 MB. Export offers PNG, JPEG, and WebP (filtered to the formats your browser supports writing).',
    },
    {
      q: 'Can I compare my edited photo with the original?',
      a: 'Yes. Use the Before/After toggle above the canvas to inspect the untouched original (with your crop applied) or drag the split comparison slider across the image.',
    },
    {
      q: 'Is my photo uploaded anywhere?',
      a: 'No. Decoding, editing, filtering, and encoding all run inside your browser on your own device and disappear when you close the tab.',
    },
  ],
  accepts: {
    kinds: ['image:raster'],
    maxFiles: 1,
    action: 'Edit photo',
    intent: 'edit',
    relevance: 76,
    demoteWhen: ['undecodable'],
  },
  produces: { kinds: ['image/png', 'image/jpeg', 'image/webp'] },
  limits: { maxInputBytes: 100 * 1024 * 1024, warnBytes: 30 * 1024 * 1024 },
});
