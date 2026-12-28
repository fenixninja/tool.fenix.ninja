import { defineTool } from '@/lib/tool';

export default defineTool({
  slug: 'image-prompt-builder',
  category: 'image',
  title: 'AI Image Prompt Builder',
  description:
    'Build structured AI image prompts by picking modular styles across 7 categories, adding custom notes per category, and copying the assembled prompt.',
  intro:
    'Good image prompts combine a clear subject with consistent style, lighting, color, camera, and environment choices. Pick one preset from each of the 7 curated categories—70 modular English style prompts in total—and optionally add your own custom text inside any category.\n\nEvery selection and custom note is assembled live into a clean positive prompt and optional negative prompt ready for Flux, Midjourney, SDXL, or Gemini. Everything runs locally in your browser with zero external requests.',
  keywords: [
    'ai image prompt',
    'prompt builder',
    'prompt generator',
    'flux prompt',
    'midjourney prompt',
    'stable diffusion prompt',
    'image style presets',
    'negative prompt',
    'style selector',
  ],
  related: [
    'image/placeholder-image-generator',
    'image/image-effects',
    'image/image-filters',
    'design/palette-generator',
    'image/image-resizer',
  ],
  howItWorks: [
    'Write your base subject or scene at the top, or leave it blank to build a pure style modifier.',
    'Step through the 7 categories (Artistic Style, Lighting, Color, Camera, Subject Details, Environment, and Quality). In each category you can pick one style preset and optionally add custom free-text details.',
    'The builder deterministically joins your base subject, each selected category preset, and your per-category custom notes into a unified prompt, with negative prompt guards collected separately.',
  ],
  faq: [
    {
      q: 'Can I add my own words inside a category even if I already picked a preset?',
      a: 'Yes. Each category has both a preset selector and an optional custom text field. Both are combined in order so you can refine any category with exact details.',
    },
    {
      q: 'Which AI image generators work with these prompts?',
      a: 'The modular English clauses work with Flux, Midjourney, Stable Diffusion / SDXL, DALL-E, and Google Imagen / Gemini. You can copy the positive prompt alone or include the Negative prompt block.',
    },
    {
      q: 'Why do some style cards show a text preview instead of a photo?',
      a: 'Preview thumbnails load from /previews/prompt-styles when generated. If a thumbnail is not present yet, the card still displays the full style title, covered aspect, tags, and prompt clause.',
    },
  ],
});
