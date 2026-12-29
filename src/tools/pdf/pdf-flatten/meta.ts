import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'pdf-flatten',
  category: 'pdf',
  title: 'Flatten PDF',
  description:
    'Flatten PDF form fields and page annotations into static content, or rasterize pages at a chosen DPI in your browser.',
  intro:
    'Make a filled form or marked-up document permanent before sharing or archiving it. Vector flatten draws interactive AcroForm fields and visible annotations into the page content and strips interactive widgets while keeping existing document text selectable and clickable hyperlinks intact.\n\nWhen you need maximum lock-down—turning every page into a flat image with zero text layer or hidden objects—switch to Rasterize pages and choose the output DPI and JPEG quality. Everything runs locally in your browser.',
  keywords: [
    'flatten form fields',
    'flatten annotations',
    'lock pdf',
    'bake pdf annotations',
    'burn in pdf',
    'remove acroform',
    'non editable pdf',
    'flatten markup',
  ],
  related: [
    'pdf/fill-pdf-form',
    'pdf/rasterize-pdf',
    'pdf/pdf-editor',
    'pdf/redact-pdf',
    'pdf/protect-pdf',
    'pdf/compress-pdf',
  ],
  flags: { heavy: true, needsWorker: true },
  howItWorks: [
    'In Vector flatten mode, interactive AcroForm fields are flattened in a background worker so answers stay crisp and non-interactive.',
    'Visible page annotations with appearance streams (such as highlights, stamps, ink and free text) are drawn directly onto their pages while non-link widgets and popups are removed.',
    'Document text and clickable links remain intact in Vector flatten mode so readers can still search, select text and follow hyperlinks.',
    'In Rasterize pages mode, every page is rendered onto a canvas at your chosen DPI and JPEG quality and rebuilt as an image-only PDF.',
  ],
  faq: [
    {
      q: 'What is the difference between Vector flatten and Rasterize pages?',
      a: 'Vector flatten locks form fields and annotations into the page while keeping original text selectable and clickable links working. Rasterize pages converts every page into a JPEG picture at your chosen DPI so no selectable text or layers remain.',
    },
    {
      q: 'Does Vector flatten keep clickable links working?',
      a: 'Yes. Hyperlink annotations are preserved in Vector flatten mode, while interactive form fields, comments, highlights and popups are flattened or removed.',
    },
    {
      q: 'Which DPI should I pick when rasterizing pages?',
      a: 'Use 150 DPI for readable screen sharing and balanced file sizes, 72 DPI for compact previews, or 200 to 300 DPI when crisp printing matters.',
    },
    {
      q: 'Can this tool flatten a password-protected PDF?',
      a: 'No. Encrypted PDFs are refused because their contents cannot be rewritten without unlocking them first. Use the Unlock PDF tool beforehand.',
    },
  ],
  accepts: {
    kinds: ['application/pdf'],
    maxFiles: 1,
    action: 'Flatten',
    intent: 'protect',
    relevance: 48,
    boostWhen: ['hasForm', 'hasAnnotations'],
    demoteWhen: ['encrypted'],
  },
  produces: { kinds: ['application/pdf'] },
  limits: { maxInputBytes: 200 * 1024 * 1024, warnBytes: 50 * 1024 * 1024 },
});
