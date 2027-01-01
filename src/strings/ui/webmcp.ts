import { defineStrings } from '@/lib/strings';

/** Confirmation and error messages for the lazy WebMCP browser adapter. */
export const s = defineStrings('ui/webmcp', {
  confirmDownload: (filename: string) => `Allow the agent to download ${filename}?`,
  confirmDownloads: (count: number) => `Allow the agent to download ${count} files?`,
  confirmHardwareCapture: (title: string) =>
    `${title} requires interactive microphone or screen capture with a user stop gesture.`,
  downloadDenied: 'File download was declined.',
  missingTextInput: 'Input text is required.',
  missingFileInput: 'At least one input file is required.',
  tooFewFiles: (min: number) =>
    min === 1 ? 'At least 1 file is required.' : `At least ${min} files are required.`,
  noDrawingSurface: 'Could not open a 2D drawing context on this browser.',
  outputTooLarge: (width: number, height: number) =>
    `Canvas output (${width}x${height}) exceeds browser drawing limits.`,
  hardwareCaptureOnly:
    'Live microphone or screen recording requires an interactive user gesture on the page.',
  previewOnlyUnsupported: 'Preview-only visual tools do not produce serializable exports.',
  unknownToolKind: 'Unsupported tool adapter.',
  defaultToolDescription: 'Run this browser-local tool.',
});
