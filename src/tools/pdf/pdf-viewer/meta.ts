import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'pdf-viewer',
  category: 'pdf',
  title: 'PDF Viewer',
  description:
    'View PDF documents in your browser with page zoom, display rotation, bookmarks outline, thumbnails and full-text search.',
  intro:
    'Open and read any PDF directly inside your browser tab with crisp vector page rendering and zero uploads. Adjust zoom to fit the reading column or inspect fine details up to 200%, rotate sideways scans for comfortable reading without modifying the original file, and step through pages smoothly.\n\nUse the collapsible sidebar to browse page thumbnails or jump straight to sections via the document’s bookmarks outline. Search across all pages at once to locate matching snippets and jump directly to every occurrence.',
  keywords: [
    'read pdf',
    'open pdf',
    'pdf reader',
    'pdf bookmarks',
    'pdf outline',
    'search pdf text',
    'rotate pdf view',
    'zoom pdf',
  ],
  related: [
    'pdf/pdf-editor',
    'pdf/pdf-presentation',
    'pdf/pdf-to-text',
    'pdf/pdf-bookmarks-editor',
    'pdf/rotate-pdf',
    'pdf/split-pdf',
  ],
  flags: { heavy: true },
  howItWorks: [
    'The site’s self-hosted copy of pdf.js opens your PDF directly from device memory without sending anything over the network.',
    'Pages render onto a high-DPI canvas sized to your zoom level and display rotation, leaving the underlying file untouched.',
    'Document outlines and named destinations are resolved into a clickable bookmarks tree alongside lazy page thumbnails.',
    'Full-text search reads text content across every page in the background and lists matching snippets you can jump to immediately.',
  ],
  faq: [
    {
      q: 'Does rotating pages in the viewer change my PDF file?',
      a: 'No. Display rotation only turns how pages appear on screen while you read. To save a permanently rotated copy, use the Rotate PDF tool.',
    },
    {
      q: 'Can I open a password-protected PDF?',
      a: 'Yes. Protected PDFs prompt for their open password, send it straight to the local reader and keep nothing stored.',
    },
    {
      q: 'Why does text search find nothing on a scanned PDF?',
      a: 'Scanned PDFs store page images rather than embedded text. Run OCR PDF first to add a searchable text layer.',
    },
    {
      q: 'Are my PDFs uploaded anywhere while viewing?',
      a: 'No. Everything happens locally inside this browser tab and nothing leaves your device.',
    },
  ],
  accepts: {
    kinds: ['application/pdf'],
    maxFiles: 1,
    action: 'View',
    intent: 'inspect',
    relevance: 62,
  },
  produces: { kinds: ['application/pdf'] },
  limits: { maxInputBytes: 200 * 1024 * 1024, warnBytes: 50 * 1024 * 1024 },
});
