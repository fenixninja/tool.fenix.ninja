import { pluralize } from '@/lib/format';
import { defineStrings } from '@/lib/strings';

export const s = defineStrings('pdf/pdf-flatten', {
  mode: 'Flatten mode',
  vectorFlatten: 'Vector (keep text)',
  rasterizePages: 'Rasterize pages',
  dpi: 'Resolution',
  dpi72: '72 DPI',
  dpi150: '150 DPI',
  dpi200: '200 DPI',
  dpi300: '300 DPI',
  quality: 'JPEG quality',
  action: 'Flatten PDF',
  dropTitle: 'Drop a PDF to flatten',
  dropHint: 'or choose a file. Processing stays in this browser.',
  zipName: 'flattened-pdfs.zip',
  suffix: '-flattened',

  loading: 'Opening PDF…',
  flatteningVector: 'Flattening forms and annotations…',
  pageOf: (page: number, total: number) => `Rasterizing page ${page} of ${total}…`,
  saving: 'Saving flattened PDF…',
  doneHeadline: (pages: number) => `Flattened ${pluralize(pages, 'page')}`,
  vectorDetail: (fields: number, annotations: number, links: number) =>
    `${pluralize(fields, 'form field')} flattened · ${pluralize(annotations, 'annotation')} removed or baked · ${pluralize(links, 'link')} kept`,
  rasterDetail: (dpi: number, reduced: number) =>
    reduced > 0
      ? `Rasterized at ${dpi} DPI (${pluralize(reduced, 'large page')} scaled down to fit memory limits)`
      : `Rasterized at ${dpi} DPI (image-only pages)`,

  encrypted: 'This PDF is password-protected.',
  encryptedHelp: 'Unlock the PDF first before flattening it.',
  couldNotRead: 'That file could not be opened as a PDF.',
  damaged: 'The file may be damaged or use an unsupported PDF structure.',
  noPages: 'This PDF has no pages to flatten.',
});
