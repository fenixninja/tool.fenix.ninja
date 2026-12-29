import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'pdf-presentation',
  category: 'pdf',
  title: 'PDF Presentation',
  description:
    'Present any PDF as a full-screen slideshow with keyboard navigation, slide thumbnails, a virtual laser pointer and an elapsed timer.',
  intro:
    'Turn any slide deck or multi-page PDF into a clean distraction-free presentation right in your browser. Step through slides with keyboard shortcuts, preload the next slide automatically for instant transitions, and enter full-screen mode with an automatic full-viewport fallback.\n\nKeep track of pacing with the built-in elapsed timer, highlight details with a customizable virtual laser pointer, jump directly from the collapsible thumbnail strip, or blank the screen with a single key.',
  keywords: [
    'pdf slideshow',
    'present pdf',
    'fullscreen pdf',
    'pdf presenter',
    'laser pointer pdf',
    'pdf deck',
    'slide timer',
    'presentation mode',
  ],
  related: [
    'pdf/pdf-viewer',
    'pdf/pptx-to-pdf',
    'pdf/pdf-page-organizer',
    'pdf/pdf-n-up',
    'pdf/pdf-editor',
    'pdf/split-pdf',
  ],
  flags: { heavy: true },
  howItWorks: [
    'Your browser opens the PDF locally via self-hosted pdf.js with zero file uploads.',
    'The active slide renders to fit the screen or slide width while the next slide preloads offscreen for smooth transitions.',
    'Keyboard shortcuts advance slides, toggle fullscreen, activate the virtual laser pointer, open thumbnails, control the timer, or black out the screen.',
    'When native Fullscreen API access is unavailable or declined, the stage expands gracefully into a full-viewport overlay.',
  ],
  faq: [
    {
      q: 'What keyboard shortcuts are available during a presentation?',
      a: 'Use ArrowRight, Space or PageDown for the next slide, ArrowLeft or PageUp for the previous slide, Home and End to jump to start or finish, F for fullscreen, L for the laser pointer, T for thumbnails, P to pause or resume the timer, and B to black out the screen.',
    },
    {
      q: 'What happens if my browser blocks or lacks the Fullscreen API?',
      a: 'The presentation automatically falls back to a full-viewport fixed overlay so you can still present distraction-free.',
    },
    {
      q: 'Does the virtual laser pointer modify the PDF file?',
      a: 'No. The laser pointer is a live visual overlay drawn on screen only; your PDF file is never altered or uploaded.',
    },
    {
      q: 'Can I present a password-protected PDF?',
      a: 'Yes. Protected PDFs ask for their password locally, send it straight to the on-device reader and store nothing.',
    },
  ],
  accepts: {
    kinds: ['application/pdf'],
    maxFiles: 1,
    action: 'Present',
    intent: 'inspect',
    relevance: 40,
  },
  limits: { maxInputBytes: 200 * 1024 * 1024, warnBytes: 50 * 1024 * 1024 },
});
