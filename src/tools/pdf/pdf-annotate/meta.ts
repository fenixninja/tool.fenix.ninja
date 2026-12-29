import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'pdf-annotate',
  category: 'pdf',
  title: 'Annotate PDF',
  description:
    'Highlight passages, add text comments, draw freehand ink and place vector callout shapes on PDF pages without uploading files.',
  intro:
    'Mark up a document right in your browser, starting with the highlighter ready to drag across important lines. Switch to text notes for margin comments, freehand ink for quick sketches, or crisp shapes and arrows to call attention to figures that need review.\n\nEvery mark stays on your device from start to finish and saves into a clean copy whose original text remains selectable and searchable underneath.',
  keywords: [
    'pdf highlighter',
    'markup pdf',
    'review pdf',
    'comment on pdf',
    'sticky notes pdf',
    'pdf markup tool',
    'underline pdf',
    'callout pdf',
  ],
  faq: [
    {
      q: 'What starts selected when I open Annotate PDF?',
      a: 'The highlighter tool is active right away so you can mark passages immediately, and you can switch to text notes, freehand drawing, shapes or whiteout from the top bar at any time.',
    },
    {
      q: 'Will my highlights stay transparent over existing text?',
      a: 'Yes. Highlights are blended with multiply opacity over the page so words underneath remain legible both on screen and in the exported PDF.',
    },
    {
      q: 'Are annotated documents sent to an external server?',
      a: 'No. Your browser renders each page locally and writes all annotations directly into the downloaded file.',
    },
  ],
  accepts: {
    kinds: ['application/pdf'],
    maxFiles: 1,
    action: 'Annotate',
    intent: 'edit',
    relevance: 72,
    boostWhen: ['hasAnnotations'],
    demoteWhen: ['encrypted'],
  },
  produces: { kinds: ['application/pdf'] },
  limits: { maxInputBytes: 200 * 1024 * 1024, warnBytes: 50 * 1024 * 1024 },
  preset: { of: 'pdf/pdf-editor', values: { tool: 'highlight' } },
});
